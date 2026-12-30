// electron/light-reactions.ts — timed, event-triggered temporary lighting
// effects (replaces the original single "Light Presets" concept — see
// electron/types.ts's own LightReaction/LightScene comment for why these
// got split into two real lifecycles). A Reaction plays through its steps
// (once, or looping until stopped) and then hands control back to whichever
// Light Scene is currently active (electron/light-scenes.ts) — "it can have
// a reaction, and then return to the same mood that it was afterwards" was
// the direct ask that drove this split.
import { loadConfig, saveConfig } from './store';
import * as lights from './lights-manager';
import { hueSatToHex } from './lights/color';
import { getOverlayWindow } from './overlay-window';
import type { LightReaction } from './types';

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

// Reads a reaction as saved on disk BEFORE playMode existed (plain
// `loop: boolean`, no `playMode`/`durationSeconds` at all) and fills in the
// equivalent current shape — see types.ts's own LightReaction comment. Pure
// read-time normalization, not a destructive rewrite: an old reaction keeps
// playing exactly as it always did (once/loop) until its own next explicit
// save, at which point the editor writes the new shape back out itself.
function normalizeReaction(r: LightReaction & { loop?: boolean }): LightReaction {
  if (r.playMode) return r;
  return { ...r, playMode: r.loop ? 'loop' : 'once' };
}

export function listReactions(): LightReaction[] {
  return loadConfig().lightReactions.map(normalizeReaction);
}

export function saveReaction(reaction: Partial<LightReaction> & { name: string; playMode: LightReaction['playMode']; steps: LightReaction['steps'] }): LightReaction {
  const cfg = loadConfig();
  if (reaction.id) {
    const id = reaction.id;
    const next = cfg.lightReactions.map((r) => (r.id === id ? ({ ...normalizeReaction(r), ...reaction, id } as LightReaction) : r));
    saveConfig({ lightReactions: next });
    return next.find((r) => r.id === id)!;
  }
  const created: LightReaction = {
    id: uid(), name: reaction.name, playMode: reaction.playMode, durationSeconds: reaction.durationSeconds, steps: reaction.steps,
    soundUrl: reaction.soundUrl, soundVolume: reaction.soundVolume,
  };
  saveConfig({ lightReactions: [...cfg.lightReactions, created] });
  return created;
}

export function deleteReaction(id: string): void {
  stopReaction(id);
  saveConfig({ lightReactions: loadConfig().lightReactions.filter((r) => r.id !== id) });
}

// ── Playback ────────────────────────────────────────────────────────────
// Lights are borrowed through lights-manager's applyEffect/releaseEffect, so
// going back to the active Light Scene (or, with no Scene, to exactly what
// each light was showing) and sharing lights with a flash or a second
// Reaction are all handled there.
interface PlaybackHandle { stopped: boolean; timer?: ReturnType<typeof setTimeout>; wake?: () => void }
const running = new Map<string, PlaybackHandle>();
const ownerFor = (id: string) => `reaction:${id}`;

let notifyRunning: (ids: string[]) => void = () => {};
/** main.ts uses this to keep the Reactions page's Play/Stop buttons right
 *  when a Reaction ends on its own or is fired by a rule. */
export function onRunningChange(cb: (ids: string[]) => void): void { notifyRunning = cb; }

function stopHandle(handle: PlaybackHandle): void {
  handle.stopped = true;
  clearTimeout(handle.timer);
  handle.wake?.();
}

/** Holds for `ms` (or indefinitely), or until stopped — whichever is first. */
function hold(ms: number | null, handle: PlaybackHandle): Promise<void> {
  if (handle.stopped) return Promise.resolve();
  return new Promise((resolve) => {
    const t = ms === null ? undefined : setTimeout(resolve, ms);
    handle.wake = () => { clearTimeout(t); resolve(); };
  });
}

// Any hue, always saturated — a fully random RGB value is often near-black or grey.
function randomHexColor(): string {
  return hueSatToHex(Math.floor(Math.random() * 65535), 215 + Math.floor(Math.random() * 40));
}

function applyStep(owner: string, step: LightReaction['steps'][number]): void {
  for (const [target, t] of Object.entries(step.targets)) {
    lights
      .applyEffect(owner, target, { on: t.on, brightness: t.brightness, color: t.random ? randomHexColor() : t.color, transitionMs: t.transitionMs })
      .catch((err) => console.error('[light-reactions] step failed —', err?.message || err));
  }
}

function finish(id: string, handle: PlaybackHandle): void {
  stopHandle(handle);
  // Only the instance that's STILL the current one for this id gives the
  // lights back — a run superseded by a newer fireReaction() must not.
  if (running.get(id) !== handle) return;
  running.delete(id);
  notifyRunning(listRunningReactionIds());
  lights.releaseEffect(ownerFor(id), { returnToScene: true })
    .catch((err) => console.error('[light-reactions] restore failed —', err?.message || err));
}

export function listRunningReactionIds(): string[] {
  return [...running.keys()];
}

/** Stops a running Reaction — the lights go back to normal exactly as if it
 *  had finished on its own. A no-op if it isn't running. */
export function stopReaction(id: string): void {
  const handle = running.get(id);
  if (handle) finish(id, handle);
}

export function fireReaction(id: string): { ok: boolean; error?: string } {
  const reaction = listReactions().find((r) => r.id === id);
  if (!reaction) return { ok: false, error: 'Reaction not found' };
  if (!reaction.steps.length) return { ok: false, error: 'This reaction has no steps' };

  const already = running.get(id);
  if (already) stopHandle(already); // start over, without giving the lights back in between

  const handle: PlaybackHandle = { stopped: false };
  running.set(id, handle);
  notifyRunning(listRunningReactionIds());

  if (reaction.playMode === 'timed') {
    handle.timer = setTimeout(() => stopHandle(handle), Math.max(1, reaction.durationSeconds || 10) * 1000);
  }

  if (reaction.soundUrl) {
    getOverlayWindow()?.webContents.send('play-preset-sound', { url: reaction.soundUrl, volume: (reaction.soundVolume ?? 100) / 100 });
  }

  const cycles = reaction.playMode === 'loop' || reaction.playMode === 'timed';
  const holdsStill = cycles && reaction.steps.length === 1 && !Object.values(reaction.steps[0].targets).some((t) => t.random);

  (async () => {
    do {
      for (const step of reaction.steps) {
        if (handle.stopped) break;
        applyStep(ownerFor(id), step);
        // A loop of one unchanging step has nothing to repeat — just wait.
        await hold(holdsStill ? null : Math.max(50, step.durationMs || 500), handle);
      }
    } while (cycles && !handle.stopped);
    finish(id, handle);
  })();

  return { ok: true };
}
