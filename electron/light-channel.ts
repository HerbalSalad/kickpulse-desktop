// electron/light-channel.ts — everything that happens to ONE physical light,
// in order. Flashes (lights-manager.ts) and Reactions (light-reactions.ts)
// are both "temporary effects": they take over a light for a while, then give
// it back. Each used to do its own save/restore, which broke as soon as two
// overlapped — the second flash saved the FIRST flash's color as "the
// original", and left the light stuck on it.
//
// Here, the original state is captured once, when the first effect takes the
// light, and restored once, when the last effect lets go. In between, the
// most recent effect is the one showing.
import type { LightStatePatch } from './lights-manager';

export interface LightSnapshot { on: boolean; brightness: number; color: string; raw?: unknown }

export interface LightDriver {
  /** null = couldn't be read (offline, or the reply never arrived). */
  read(): Promise<LightSnapshot | null>;
  write(patch: LightStatePatch): Promise<void>;
  /** Puts back a snapshot exactly (white temperature, WLED effect...), with
   *  optional on/brightness changes on top. */
  restore(snapshot: LightSnapshot, overlay: LightStatePatch): Promise<void>;
}

interface PendingWrite { patch: LightStatePatch; cancelled: boolean; done: Promise<void> }

interface Capture {
  snapshot: Promise<LightSnapshot | null>;
  effects: Map<string, LightStatePatch>; // insertion order = stacking order, last one shows
  baseline: LightStatePatch;              // ordinary changes made while effects were running
  scene: LightStatePatch | null;          // what to go back to instead of the snapshot, see release()
}

/** Later fields win; undefined/null never erases an earlier value. */
export function mergePatch(...patches: (LightStatePatch | null | undefined)[]): LightStatePatch {
  const out: LightStatePatch = {};
  for (const p of patches) {
    if (!p) continue;
    for (const key of ['on', 'brightness', 'color', 'transitionMs'] as const) {
      if (p[key] !== undefined && p[key] !== null) (out as any)[key] = p[key];
    }
  }
  return out;
}

const withoutTransition = (p: LightStatePatch): LightStatePatch => ({ ...p, transitionMs: undefined });

export class LightChannel {
  private tail: Promise<unknown> = Promise.resolve();
  private pending: PendingWrite | null = null;
  private capture: Capture | null = null;
  // What this light was last set to outside of any effect — the fallback for
  // a light whose real state can't be read back.
  private known: LightStatePatch = {};
  private dimmedToZero = false;

  constructor(private driver: LightDriver, private label: string) {}

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    const run = this.tail.then(job, job);
    this.tail = run.catch(() => {});
    return run;
  }

  // One command at a time per light, and only the newest one waits: a slow or
  // offline light skips ahead to the current state instead of building up a
  // backlog (and never holds up the other lights).
  private write(patch: LightStatePatch): Promise<void> {
    if (this.pending) {
      this.pending.patch = mergePatch(this.pending.patch, patch);
      return this.pending.done;
    }
    const entry: PendingWrite = { patch: mergePatch(patch), cancelled: false, done: Promise.resolve() };
    this.pending = entry;
    entry.done = this.enqueue(async () => {
      if (this.pending === entry) this.pending = null;
      if (!entry.cancelled) await this.driver.write(this.normalize(entry.patch));
    });
    return entry.done;
  }

  // Brightness 0 means "dark", which no provider does consistently (Hue and
  // Govee clamp it to 1%, Magic Home loses its color) — so it's sent as off,
  // and raising the brightness again turns the light back on.
  private normalize(patch: LightStatePatch): LightStatePatch {
    if (patch.on !== false && patch.brightness !== undefined && patch.brightness <= 0) {
      this.dimmedToZero = true;
      return { on: false, transitionMs: patch.transitionMs };
    }
    const wake = this.dimmedToZero && patch.on === undefined && (patch.brightness ?? 0) > 0;
    if (wake || patch.on !== undefined) this.dimmedToZero = false;
    return wake ? { ...patch, on: true } : patch;
  }

  read(): Promise<LightSnapshot | null> {
    return this.driver.read().catch(() => null);
  }

  /** An ordinary change: a Scene, a rule, or the Devices page. Shows right
   *  away, and is also what the light goes back to after any running effect. */
  set(patch: LightStatePatch): Promise<void> {
    this.known = withoutTransition(mergePatch(this.known, patch));
    if (this.capture) this.capture.baseline = withoutTransition(mergePatch(this.capture.baseline, patch));
    return this.write(patch);
  }

  /** Shows `patch` on behalf of a temporary effect. Call as often as needed;
   *  the light stays taken until release(owner). */
  applyEffect(owner: string, patch: LightStatePatch): Promise<void> {
    if (!this.capture) {
      this.pending = null; // anything already queued must land before the snapshot, not merge with the effect
      this.capture = { snapshot: this.enqueue(() => this.read()), effects: new Map(), baseline: {}, scene: null };
    }
    const { effects } = this.capture;
    effects.set(owner, withoutTransition(mergePatch(effects.get(owner), patch)));
    if ([...effects.keys()].pop() !== owner) return Promise.resolve(); // something newer is showing
    return this.write(patch);
  }

  /** `scene`: the active Light Scene's settings for this light. Reactions
   *  pass it because they return to the Scene; a flash returns to exactly
   *  what was showing. */
  release(owner: string, scene: LightStatePatch | null = null): Promise<void> {
    const capture = this.capture;
    if (!capture?.effects.has(owner)) return Promise.resolve();
    const wasShowing = [...capture.effects.keys()].pop() === owner;
    capture.effects.delete(owner);
    if (scene) capture.scene = scene;
    if (capture.effects.size && !wasShowing) return Promise.resolve();

    if (this.pending) { this.pending.cancelled = true; this.pending = null; }
    const remaining = [...capture.effects.values()];
    if (!remaining.length) this.capture = null;
    const known = this.known;
    const overlay = mergePatch(capture.scene, capture.baseline);

    return this.enqueue(async () => {
      const snapshot = await capture.snapshot;
      if (remaining.length) {
        await this.driver.write(this.normalize(mergePatch(snapshot, overlay, ...remaining)));
        return;
      }
      if (snapshot && overlay.color === undefined) {
        this.dimmedToZero = false;
        if ((overlay.brightness ?? 1) > 0) await this.driver.restore(snapshot, overlay);
        else await this.driver.write(this.normalize(overlay));
        return;
      }
      const target = mergePatch(snapshot ?? known, overlay);
      if (Object.keys(target).length === 0) {
        console.warn(`[lights] ${this.label}: can't tell what it was showing before, so leaving it as it is`);
        return;
      }
      await restoreGeneric(this.driver, this.normalize(target));
    });
  }
}

/** Restores through ordinary commands. A light that ends up off gets its
 *  color/brightness back first, while it's still on and will accept them. */
export async function restoreGeneric(driver: Pick<LightDriver, 'write'>, target: LightStatePatch): Promise<void> {
  if (target.on === false && (target.brightness || target.color !== undefined)) {
    await driver.write({ brightness: target.brightness || undefined, color: target.color }).catch(() => {});
    await driver.write({ on: false, transitionMs: target.transitionMs });
    return;
  }
  await driver.write(target);
}
