// electron/light-addresses.ts — keeps track of lights whose address changes.
// Routers hand out addresses and can give a light a different one after a
// restart. Every brand has a permanent hardware id though, so each light's id
// is remembered, and a light that stops answering is looked up by id and its
// saved address corrected.
//
// Also covers the reverse: a light's old address now belonging to a
// DIFFERENT light, which would otherwise quietly receive its commands.
import { loadConfig, saveConfig } from './store';
import { sweepLan } from './lights/net-scan';
import * as wled from './lights/wled';
import * as elgato from './lights/elgato';
import * as govee from './lights/govee';
import * as magichome from './lights/magichome';
import * as hue from './lights/hue';
import type { LightProvider } from './types';

/** `id` missing = something of that brand answered but didn't say which one it is. */
export interface Sighting { ip: string; id?: string }

const sameId = (a?: string, b?: string) => !!a && !!b && a.toLowerCase() === b.toLowerCase();
/** WLED lights can be saved with a port ("192.168.1.5:8080"); scans only see the host. */
const hostOf = (ip = '') => ip.split(':')[0];
const sameAddress = (saved: string | undefined, seen: string) => saved === seen || (!!saved && hostOf(saved) === seen);

/** Applies what a scan or check saw to the saved lights: learns ids, corrects
 *  addresses. Returns the ids of the lights that moved. */
export function applySightings(provider: Exclude<LightProvider, 'hue'>, seen: Sighting[]): string[] {
  const moved: string[] = [];
  let changed = false;
  const all = loadConfig().lightDevices;
  const lightDevices = all.map((d) => {
    if (d.provider !== provider) return d;
    if (!d.hardwareId) {
      const here = seen.find((s) => s.id && sameAddress(d.ip, s.ip));
      // An id another saved light already has means that light moved here, and
      // this one (saved before ids were kept) is somewhere unknown.
      if (!here || all.some((x) => x.provider === provider && sameId(x.hardwareId, here.id))) return d;
      changed = true;
      return { ...d, hardwareId: here.id };
    }
    const sightings = seen.filter((s) => sameId(s.id, d.hardwareId));
    if (sightings.length) {
      // Several addresses can be right at once (Wi-Fi and Ethernet).
      if (sightings.some((s) => sameAddress(d.ip, s.ip))) return d;
      changed = true;
      moved.push(d.id);
      return { ...d, ip: sightings[0].ip };
    }
    if (d.ip && seen.some((s) => s.id && sameAddress(d.ip, s.ip))) {
      changed = true; // another light has this address now; wait until ours is seen again
      return { ...d, ip: undefined };
    }
    return d;
  });
  if (changed) saveConfig({ lightDevices });
  return moved;
}

function applyBridgeSightings(seen: Sighting[]): string[] {
  const cfg = loadConfig();
  const moves = new Map<string, string>();
  let changed = false;
  const hueBridges = cfg.hueBridges.map((b) => {
    if (!b.bridgeId) {
      const here = seen.find((s) => s.id && s.ip === b.bridgeIp);
      if (!here) return b;
      changed = true;
      return { ...b, bridgeId: here.id };
    }
    const now = seen.find((s) => sameId(s.id, b.bridgeId));
    if (!now || now.ip === b.bridgeIp) return b;
    changed = true;
    moves.set(b.bridgeIp, now.ip);
    return { ...b, bridgeIp: now.ip };
  });
  if (!changed) return [];
  const moved = cfg.lightDevices.filter((d) => d.provider === 'hue' && d.bridgeIp && moves.has(d.bridgeIp));
  saveConfig({
    hueBridges,
    ...(moved.length ? { lightDevices: cfg.lightDevices.map((d) => (moved.includes(d) ? { ...d, bridgeIp: moves.get(d.bridgeIp!)! } : d)) } : {}),
  });
  return moved.map((d) => d.id);
}

// WLED and Elgato are asked directly at their saved address first; the whole
// network is only searched when one isn't there.
async function checkHttpLights(provider: 'wled' | 'elgato', identify: (ip: string, timeoutMs?: number) => Promise<Sighting | null>): Promise<string[]> {
  const devices = loadConfig().lightDevices.filter((d) => d.provider === provider);
  const atSavedAddress = await Promise.all(devices.map((d) => (d.ip ? identify(d.ip, 3000) : null)));
  const seen = atSavedAddress.filter((s): s is Sighting => !!s);
  const lost = devices.some((d) => d.hardwareId && !seen.some((s) => sameId(s.id, d.hardwareId)));
  if (lost) seen.push(...await sweepLan((ip) => identify(ip)));
  return applySightings(provider, seen);
}

async function checkHueBridges(): Promise<string[]> {
  const { hueBridges } = loadConfig();
  const atSavedAddress: (Sighting | null)[] = await Promise.all(hueBridges.map((b) => hue.identifyHueBridge(b.bridgeIp, 3000)));
  const seen = atSavedAddress.filter((s): s is Sighting => !!s);
  const lost = hueBridges.some((b) => b.bridgeId && !seen.some((s) => sameId(s.id, b.bridgeId)));
  if (lost) seen.push(...await sweepLan((ip) => hue.identifyHueBridge(ip)));
  return applyBridgeSightings(seen);
}

let running: Promise<string[]> | null = null;

/** Checks every saved light. Resolves with the ids of the ones that moved. */
export function checkLightAddresses(): Promise<string[]> {
  running ??= (async () => {
    const { lightDevices, hueBridges } = loadConfig();
    const has = (p: LightProvider) => lightDevices.some((d) => d.provider === p);
    const checks: Promise<string[]>[] = [];
    if (has('wled')) checks.push(checkHttpLights('wled', wled.identifyWled));
    if (has('elgato')) checks.push(checkHttpLights('elgato', elgato.identifyElgato));
    // These two answer a broadcast, so one question covers the whole network.
    if (has('govee')) checks.push(govee.discoverGoveeDevices().then((r) => applySightings('govee', r.devices.map((d) => ({ ip: d.ip, id: d.deviceId })))));
    if (has('magichome')) checks.push(magichome.discoverMagicHomeDevices().then((found) => applySightings('magichome', found)));
    if (hueBridges.length) checks.push(checkHueBridges());
    const results = await Promise.allSettled(checks);
    for (const r of results) if (r.status === 'rejected') console.error('[lights] address check failed —', r.reason?.message || r.reason);
    return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
  })().finally(() => { running = null; });
  return running;
}
