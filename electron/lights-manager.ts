// electron/lights-manager.ts — the unified layer the renderer (DevicesPage)
// and Pulse Engine (via handleWsMessage) both go through, so neither has to
// know which provider a given configured light actually is.
import { loadConfig, saveConfig } from './store';
import * as wled from './lights/wled';
import * as hue from './lights/hue';
import * as govee from './lights/govee';
import * as elgato from './lights/elgato';
import * as magichome from './lights/magichome';
import { applySightings, checkLightAddresses, type Sighting } from './light-addresses';
import { LightChannel, mergePatch, restoreGeneric, type LightDriver } from './light-channel';
import type { LightDeviceConfig, LightState } from './types';

function uid(): string {
  return `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function listDeviceConfigs(): LightDeviceConfig[] {
  return loadConfig().lightDevices;
}

// People paste "http://192.168.1.50/" as often as a bare IP.
function cleanHost(input: string): string {
  return String(input ?? '').trim().replace(/^[a-z]+:\/\//i, '').replace(/[/?#].*$/, '');
}

function hueBridgeFor(d: LightDeviceConfig) {
  const bridge = loadConfig().hueBridges.find((b) => b.bridgeIp === d.bridgeIp);
  if (!bridge || !d.hueLightId) throw new Error('Its Hue bridge is no longer paired');
  return { ip: bridge.bridgeIp, username: bridge.username, lightId: d.hueLightId };
}

// Every Hue light is read through its bridge's one "list lights" call, so
// lights on the same bridge share a single request.
const hueReads = new Map<string, ReturnType<typeof hue.listHueLights>>();
function readHueBridge(ip: string, username: string) {
  const key = `${ip} ${username}`;
  let read = hueReads.get(key);
  if (!read) {
    read = hue.listHueLights(ip, username).finally(() => hueReads.delete(key));
    hueReads.set(key, read);
  }
  return read;
}

// The one place that knows which provider a device is.
function driverFor(d: LightDeviceConfig): LightDriver {
  const ip = d.ip ?? '';
  switch (d.provider) {
    case 'wled': return {
      read: () => wled.getWledState(ip),
      write: (patch) => wled.setWledState(ip, patch),
      restore: (snap, overlay) => wled.restoreWledState(ip, snap.raw, overlay),
    };
    case 'govee': return {
      read: async () => {
        const s = await govee.getGoveeState(ip);
        return s && { on: s.on, brightness: s.brightness, color: s.color, raw: s };
      },
      write: (patch) => govee.setGoveeState(ip, patch), // transitionMs has no equivalent here — ignored
      restore: async (snap, overlay) => {
        const { kelvin } = snap.raw as govee.GoveeState;
        await restoreGeneric({ write: (patch) => govee.setGoveeState(ip, patch.color !== undefined && kelvin ? { ...patch, kelvin } : patch) }, mergePatch(snap, overlay));
      },
    };
    case 'elgato': return {
      // Color is a neutral placeholder: these are white-only panel lights.
      read: async () => {
        const s = await elgato.getElgatoState(ip);
        return s && { ...s, color: 'ffffff' };
      },
      write: (patch) => elgato.setElgatoState(ip, patch), // color/transitionMs have no equivalent here — ignored, see lights/elgato.ts
      restore: (snap, overlay) => elgato.setElgatoState(ip, mergePatch(snap, overlay)),
    };
    case 'magichome': {
      const write = (patch: LightStatePatch) => magichome.setMagicHomeState(ip, patch); // transitionMs has no equivalent here — ignored
      return {
        read: () => magichome.getMagicHomeState(ip),
        write,
        restore: (snap, overlay) => restoreGeneric({ write }, mergePatch(snap, overlay)),
      };
    }
    default: return {
      read: async () => {
        const { ip: bridgeIp, username, lightId } = hueBridgeFor(d);
        const l = (await readHueBridge(bridgeIp, username)).find((x) => x.id === lightId);
        return l && l.reachable ? { on: l.on, brightness: l.brightness, color: l.color, raw: l.raw } : null;
      },
      write: async (patch) => {
        const { ip: bridgeIp, username, lightId } = hueBridgeFor(d);
        await hue.setHueLightState(bridgeIp, username, lightId, patch);
      },
      restore: async (snap, overlay) => {
        const { ip: bridgeIp, username, lightId } = hueBridgeFor(d);
        await hue.restoreHueLightState(bridgeIp, username, lightId, snap.raw, overlay);
      },
    };
  }
}

const channels = new Map<string, LightChannel>();
function channelFor(d: LightDeviceConfig): LightChannel {
  let channel = channels.get(d.id);
  if (!channel) {
    // The driver is looked up per command, because the address can be
    // corrected (light-addresses.ts) while the light is mid-effect.
    const driver = (): LightDriver => {
      const now = loadConfig().lightDevices.find((x) => x.id === d.id) ?? d;
      if (now.provider !== 'hue' && !now.ip) throw new Error("It isn't on your network right now");
      return driverFor(now);
    };
    channel = new LightChannel({
      read: async () => driver().read(),
      write: async (patch) => driver().write(patch),
      restore: async (snap, overlay) => driver().restore(snap, overlay),
    }, d.name);
    channels.set(d.id, channel);
  }
  return channel;
}

function devicesFor(target: string): LightDeviceConfig[] {
  const { lightDevices } = loadConfig();
  return target === 'all' ? lightDevices : lightDevices.filter((d) => d.id === target);
}

// Live state for every configured device — queried fresh each call (lights
// can be changed by hand, by another app, or by WLED's own preset cycling,
// so nothing here is cached). A device that's unreachable right now still
// shows up, just flagged `reachable: false`, rather than silently vanishing
// from the list.
export function listLiveStates(): Promise<LightState[]> {
  return Promise.all(loadConfig().lightDevices.map(async (d): Promise<LightState> => {
    const s = await channelFor(d).read();
    const base = { id: d.id, provider: d.provider, name: d.name };
    if (s) return { ...base, reachable: true, on: s.on, brightness: s.brightness, color: s.color };
    // A Govee light that doesn't answer may only be having its replies
    // blocked (firewall, or another app holding port 4002) — commands still
    // get through, so say "don't know" rather than "offline".
    if (d.provider === 'govee' && d.ip) return { ...base, reachable: true, stateUnknown: true, on: false, brightness: 100, color: 'ffffff' };
    return { ...base, reachable: false, on: false, brightness: 0, color: 'ffffff' };
  }));
}

// Scan results also go through applySightings, so a light that moved shows up
// as the one already added instead of as a new one.
function noteScan<T extends Sighting>(provider: 'wled' | 'elgato' | 'govee' | 'magichome', found: T[]): T[] {
  applySightings(provider, found);
  return found;
}

// Right after a light is added: ask it for its permanent id.
function rememberIds(): void {
  checkLightAddresses().catch(() => {});
}

export async function addWledDevice(input: string, nameOverride?: string): Promise<{ ok: boolean; error?: string; device?: LightDeviceConfig }> {
  const ip = cleanHost(input);
  const test = await wled.testWled(ip);
  if (!test.ok) return { ok: false, error: test.error };
  const cfg = loadConfig();
  if (cfg.lightDevices.some((d) => d.provider === 'wled' && d.ip === ip)) return { ok: false, error: 'That device is already added' };
  const device: LightDeviceConfig = { id: uid(), provider: 'wled', name: nameOverride || test.name || ip, ip };
  saveConfig({ lightDevices: [...cfg.lightDevices, device] });
  rememberIds();
  return { ok: true, device };
}

// discoverWledOnNetwork (2026-10-16) — "is connecting with an IP the best
// way... Lumia had a nice interface and way to actually search for
// devices." A real local-network scan (see wled.ts's own discoverWledDevices
// for the full reasoning) rather than only manual IP entry.
export async function discoverWledOnNetwork(onProgress?: (scanned: number, total: number) => void) {
  return noteScan('wled', await wled.discoverWledDevices(onProgress));
}

// Govee (2026-10-16) — same "scan the network" UX as WLED above, but via
// Govee's own real UDP LAN-API discovery broadcast instead of an HTTP
// sweep (see lights/govee.ts's own header for the full protocol writeup
// and what is/isn't independently verified against real hardware).
export async function discoverGoveeOnNetwork() {
  const outcome = await govee.discoverGoveeDevices();
  noteScan('govee', outcome.devices.map((d) => ({ ip: d.ip, id: d.deviceId })));
  return outcome;
}

export function addGoveeDevice(input: string, nameOverride: string | undefined, sku: string | undefined): { ok: boolean; error?: string; device?: LightDeviceConfig } {
  const ip = cleanHost(input);
  if (!ip) return { ok: false, error: 'Enter an IP address' };
  const cfg = loadConfig();
  if (cfg.lightDevices.some((d) => d.provider === 'govee' && d.ip === ip)) return { ok: false, error: 'That device is already added' };
  const device: LightDeviceConfig = { id: uid(), provider: 'govee', name: nameOverride || sku || ip, ip };
  saveConfig({ lightDevices: [...cfg.lightDevices, device] });
  rememberIds();
  return { ok: true, device };
}

export async function addElgatoDevice(input: string, nameOverride?: string): Promise<{ ok: boolean; error?: string; device?: LightDeviceConfig }> {
  const ip = cleanHost(input);
  const test = await elgato.testElgato(ip);
  if (!test.ok) return { ok: false, error: test.error };
  const cfg = loadConfig();
  if (cfg.lightDevices.some((d) => d.provider === 'elgato' && d.ip === ip)) return { ok: false, error: 'That device is already added' };
  const device: LightDeviceConfig = { id: uid(), provider: 'elgato', name: nameOverride || test.name || ip, ip };
  saveConfig({ lightDevices: [...cfg.lightDevices, device] });
  rememberIds();
  return { ok: true, device };
}

// discoverElgatoOnNetwork (2026-10-30, direct request: "connect elgato
// devices") — same "scan the network" UX as WLED above (see
// lights/elgato.ts's own header for why a subnet sweep was chosen here too).
export async function discoverElgatoOnNetwork(onProgress?: (scanned: number, total: number) => void) {
  return noteScan('elgato', await elgato.discoverElgatoDevices(onProgress));
}

// Magic Home / LuYa (2026-11-11, direct request: "add magic home and luya
// support for lights") — see lights/magichome.ts's own header for the real
// protocol writeup and why these two brand names share one implementation.
// testMagicHome validates the IP (a real TCP state-query round trip) before
// saving, same "don't save a device that never answered" shape WLED/Elgato
// already use.
export async function addMagicHomeDevice(input: string, nameOverride?: string): Promise<{ ok: boolean; error?: string; device?: LightDeviceConfig }> {
  const ip = cleanHost(input);
  const test = await magichome.testMagicHome(ip);
  if (!test.ok) return { ok: false, error: test.error };
  const cfg = loadConfig();
  if (cfg.lightDevices.some((d) => d.provider === 'magichome' && d.ip === ip)) return { ok: false, error: 'That device is already added' };
  const device: LightDeviceConfig = { id: uid(), provider: 'magichome', name: nameOverride || ip, ip };
  saveConfig({ lightDevices: [...cfg.lightDevices, device] });
  rememberIds();
  return { ok: true, device };
}

export async function discoverMagicHomeOnNetwork() {
  return noteScan('magichome', await magichome.discoverMagicHomeDevices());
}

export async function discoverHueBridges() {
  return hue.discoverHueBridges();
}

// Attempts ONE pairing request — the caller (DevicesPage) is expected to
// retry this every second or two while showing "press the button on your
// bridge", matching Hue's own real pairing flow (it's not a blocking wait
// on this side, the bridge just keeps rejecting until the button is
// physically pressed).
export async function pairHueBridge(input: string) {
  const ip = cleanHost(input);
  const result = await hue.pairHueBridge(ip);
  if (result.ok) {
    // Pairing again (after a bridge reset, say) issues a new key — replace the
    // dead one, or the re-pair "succeeds" and nothing starts working.
    const bridgeId = (await hue.identifyHueBridge(ip, 3000))?.id;
    const cfg = loadConfig();
    const isThisOne = (b: { bridgeIp: string; bridgeId?: string }) =>
      b.bridgeIp === ip || (!!bridgeId && b.bridgeId?.toLowerCase() === bridgeId.toLowerCase());
    const oldIps = cfg.hueBridges.filter(isThisOne).map((b) => b.bridgeIp);
    saveConfig({
      hueBridges: [...cfg.hueBridges.filter((b) => !isThisOne(b)), { bridgeIp: ip, username: result.username, ...(bridgeId ? { bridgeId } : {}) }],
      // Paired again at a new address: its lights come along.
      lightDevices: cfg.lightDevices.map((d) => (d.provider === 'hue' && d.bridgeIp && oldIps.includes(d.bridgeIp) ? { ...d, bridgeIp: ip } : d)),
    });
  }
  return result;
}

export function listPairedHueBridges() {
  return loadConfig().hueBridges;
}

export async function listHueBridgeLights(bridgeIp: string) {
  const bridge = loadConfig().hueBridges.find((b) => b.bridgeIp === bridgeIp);
  if (!bridge) throw new Error('Bridge not paired');
  const found = await hue.listHueLights(bridge.bridgeIp, bridge.username);
  return found.map(({ raw: _raw, ...light }) => light);
}

export function addHueLightDevice(bridgeIp: string, hueLightId: string, name: string): LightDeviceConfig {
  const cfg = loadConfig();
  if (cfg.lightDevices.some((d) => d.provider === 'hue' && d.bridgeIp === bridgeIp && d.hueLightId === hueLightId)) {
    throw new Error('That light is already added');
  }
  const device: LightDeviceConfig = { id: uid(), provider: 'hue', name, bridgeIp, hueLightId };
  saveConfig({ lightDevices: [...cfg.lightDevices, device] });
  return device;
}

export function removeDevice(id: string): void {
  const cfg = loadConfig();
  saveConfig({ lightDevices: cfg.lightDevices.filter((d) => d.id !== id) });
  channels.delete(id);
}

export function renameDevice(id: string, name: string): void {
  const cfg = loadConfig();
  saveConfig({ lightDevices: cfg.lightDevices.map((d) => (d.id === id ? { ...d, name } : d)) });
}

export interface LightStatePatch {
  on?: boolean;
  brightness?: number; // 0-100
  color?: string;       // hex, no #
  // transitionMs (2026-10-18, Light Scenes/Reactions) — a smooth crossfade
  // into the new state instead of an instant jump. Real, supported on WLED
  // (`tt`) and Hue (`transitiontime`) — Govee's real LAN control protocol has
  // no such parameter at all (confirmed against its own documented command
  // set, see lights/govee.ts), so it's silently ignored there: every Govee
  // change is instant regardless of this field, same "degrade, don't error"
  // shape every other per-provider capability gap in this file already uses.
  transitionMs?: number;
}

// How often failing commands may trigger a search. A light that's simply
// unplugged would otherwise have the whole network searched on every event.
const ADDRESS_CHECK_EVERY_MS = 10 * 60_000;
let lastAddressCheck = 0;

/** Finds lights whose address changed and brings them back in line with the
 *  active Light Scene. Resolves with how many were found. */
export async function findMovedLights(): Promise<number> {
  lastAddressCheck = Date.now();
  const moved = await checkLightAddresses();
  if (!moved.length) return 0;
  const cfg = loadConfig();
  const scene = cfg.lightScenes.find((s) => s.id === cfg.activeLightSceneId);
  const back = cfg.lightDevices.filter((d) => moved.includes(d.id));
  console.log(`[lights] new address found for: ${back.map((d) => d.name).join(', ')}`);
  if (scene) {
    await Promise.all(back.map((d) => channelFor(d).set(mergePatch(scene.targets.all, scene.targets[d.id])).catch((err) => console.error(`[lights] ${d.name}:`, err?.message || err))));
  }
  return moved.length;
}

// target: a specific device id, or 'all' — the same "one specific X, or
// every X" convention this app's other Pulse Engine-reachable targets
// (spin_wheel's configId, add_subathon_time's timerId) already use. Each
// device call is independent and non-blocking of the others — one
// unreachable light failing never stops the rest from updating. Rejects
// afterwards, naming whichever lights failed.
async function onEach(devices: LightDeviceConfig[], action: (channel: LightChannel, d: LightDeviceConfig) => Promise<void>): Promise<void> {
  const failures: string[] = [];
  await Promise.all(devices.map((d) => action(channelFor(d), d).catch((err) => { failures.push(`${d.name}: ${friendlyError(err)}`); })));
  if (failures.length) {
    // Maybe the router moved it. Too late for this command, but not the next.
    if (Date.now() - lastAddressCheck > ADDRESS_CHECK_EVERY_MS) findMovedLights().catch(() => {});
    throw new Error(failures.join('; '));
  }
}

function friendlyError(err: any): string {
  if (err?.name === 'AbortError') return 'Timed out reaching that light';
  if (err?.message === 'fetch failed') return "Couldn't reach that light";
  return err?.message || String(err);
}

export function setDeviceState(target: string, patch: LightStatePatch): Promise<void> {
  return onEach(devicesFor(target), (channel) => channel.set(patch));
}

// ── Temporary effects ── used by flashes (below) and Light Reactions. See
// light-channel.ts for how overlapping effects and the restore work.
export function applyEffect(owner: string, target: string, patch: LightStatePatch): Promise<void> {
  return onEach(devicesFor(target), (channel) => channel.applyEffect(owner, patch));
}

export function releaseEffect(owner: string, opts: { returnToScene?: boolean } = {}): Promise<void> {
  const cfg = loadConfig();
  const scene = opts.returnToScene ? cfg.lightScenes.find((s) => s.id === cfg.activeLightSceneId) : undefined;
  return onEach(cfg.lightDevices, (channel, d) => channel.release(owner, scene ? mergePatch(scene.targets.all, scene.targets[d.id]) : null));
}

// ── Momentary hold (2026-10-22) — show a state, then go back to whatever
// was there: either after a fixed local timer (holdId omitted — a plain
// flash set directly on a Pulse Engine rule's action), or by waiting for an
// explicit revertHold() call instead (holdId present — a Chat Bot Command's
// "Duration" field, which the server extends to wait for a paired TTS/sound
// effect to actually finish before telling us to revert). A generous local
// backstop still exists for the holdId case, in case the server's
// light.revertHold broadcast is ever lost (a WS reconnect gap, etc.) — the
// server itself already guarantees sending it within holdMs + 20s, so this
// is a last resort, not the normal path. ──
const _pendingHolds = new Map<string, Set<() => void>>();
let _flashCount = 0;

export async function setDeviceStateMomentary(
  target: string,
  patch: LightStatePatch,
  opts: { holdMs: number; holdId?: string },
): Promise<void> {
  if (devicesFor(target).length === 0) return;
  const owner = `flash:${++_flashCount}`;
  const { holdId } = opts;

  let ended = false;
  const end = () => {
    if (ended) return;
    ended = true;
    clearTimeout(timer);
    if (holdId) {
      const holds = _pendingHolds.get(holdId);
      holds?.delete(end);
      if (!holds?.size) _pendingHolds.delete(holdId);
    }
    releaseEffect(owner).catch((err) => console.error('[lights] revert failed —', err?.message || err));
  };

  // Registered before the first command goes out, so a revert that arrives
  // while a slow light is still being read isn't missed.
  let timer: ReturnType<typeof setTimeout> | undefined;
  if (holdId) {
    timer = setTimeout(end, opts.holdMs + 30_000);
    if (!_pendingHolds.has(holdId)) _pendingHolds.set(holdId, new Set());
    _pendingHolds.get(holdId)!.add(end);
  }
  const shown = applyEffect(owner, target, patch);
  if (!holdId) timer = setTimeout(end, Math.max(50, opts.holdMs));
  await shown;
}

// Called from main.ts's inbound 'light.revertHold' WS handler (the
// server's authoritative "it's safe to revert now" signal).
export function revertHold(holdId: string): void {
  for (const end of [...(_pendingHolds.get(holdId) ?? [])]) end();
}
