// electron/ipc/lights.ts — the pages' calls for lights, Light Scenes and
// Light Reactions, the Pulse Engine events that control them, and telling the
// website which ones exist so its rule editor can offer them.
import { ipcMain } from 'electron';
import { reportLightDevices, reportLightScenes, reportLightReactions } from '../api';
import * as lights from '../lights-manager';
import * as lightScenes from '../light-scenes';
import * as lightReactions from '../light-reactions';
import { loadConfig } from '../store';

// reportLightDevicesNow — tells the website what lights exist right now,
// so Pulse Engine's own "Set Light State" action can offer a real device
// picker. Called after every add/remove/rename, at startup, and every few
// minutes (the website forgets them after 10) — best-effort,
// a failure here just means the website's picker stays stale a bit
// longer, never worth surfacing to the user.
function reportLightDevicesNow(): void {
  const apiKey = loadConfig().apiKey;
  if (!apiKey) return;
  reportLightDevices(apiKey, lights.listDeviceConfigs().map((d) => ({ id: d.id, name: d.name }))).catch(() => {});
}

// reportLightScenesNow/reportLightReactionsNow (2026-10-21) — same
// reasoning as reportLightDevicesNow right above, for the website's own
// "Set Light Scene"/"Fire a Light Reaction" action pickers.
function reportLightScenesNow(): void {
  const apiKey = loadConfig().apiKey;
  if (!apiKey) return;
  reportLightScenes(apiKey, lightScenes.listScenes().map((s) => ({ id: s.id, name: s.name }))).catch(() => {});
}
function reportLightReactionsNow(): void {
  const apiKey = loadConfig().apiKey;
  if (!apiKey) return;
  reportLightReactions(apiKey, lightReactions.listReactions().map((r) => ({ id: r.id, name: r.name }))).catch(() => {});
}

export function reportLights(): void {
  reportLightDevicesNow();
  reportLightScenesNow();
  reportLightReactionsNow();
}

/** `send` delivers to the main window, if it's open. */
export function registerLightsIpc(send: (channel: string, data: unknown) => void): void {
  lightReactions.onRunningChange((ids) => send('lights:running-reactions-update', ids));

  ipcMain.handle('lights:list-devices', () => lights.listDeviceConfigs());
  ipcMain.handle('lights:list-live-states', () => lights.listLiveStates());
  ipcMain.handle('lights:find-moved', () => lights.findMovedLights());
  ipcMain.handle('lights:add-wled', async (_e, ip: string, name?: string) => {
    const res = await lights.addWledDevice(ip, name);
    if (res.ok) reportLightDevicesNow();
    return res;
  });
  // Progress is sent along the way, for the page's "scanned 120/254".
  ipcMain.handle('lights:discover-wled', (e) =>
    lights.discoverWledOnNetwork((scanned, total) => e.sender.send('lights:discover-wled-progress', { scanned, total }))
  );
  ipcMain.handle('lights:add-elgato', async (_e, ip: string, name?: string) => {
    const res = await lights.addElgatoDevice(ip, name);
    if (res.ok) reportLightDevicesNow();
    return res;
  });
  ipcMain.handle('lights:discover-elgato', (e) =>
    lights.discoverElgatoOnNetwork((scanned, total) => e.sender.send('lights:discover-elgato-progress', { scanned, total }))
  );
  ipcMain.handle('lights:discover-govee', () => lights.discoverGoveeOnNetwork());
  ipcMain.handle('lights:add-govee', (_e, ip: string, name: string | undefined, sku: string | undefined) => {
    const res = lights.addGoveeDevice(ip, name, sku);
    if (res.ok) reportLightDevicesNow();
    return res;
  });
  ipcMain.handle('lights:discover-magichome', () => lights.discoverMagicHomeOnNetwork());
  ipcMain.handle('lights:add-magichome', async (_e, ip: string, name?: string) => {
    const res = await lights.addMagicHomeDevice(ip, name);
    if (res.ok) reportLightDevicesNow();
    return res;
  });
  ipcMain.handle('lights:discover-hue-bridges', () => lights.discoverHueBridges());
  ipcMain.handle('lights:pair-hue-bridge', (_e, ip: string) => lights.pairHueBridge(ip));
  ipcMain.handle('lights:list-paired-hue-bridges', () => lights.listPairedHueBridges());
  ipcMain.handle('lights:list-hue-bridge-lights', async (_e, bridgeIp: string) => {
    try { return { ok: true, lights: await lights.listHueBridgeLights(bridgeIp) }; }
    catch (err: any) { return { ok: false, error: err?.message || 'Failed to load lights from that bridge', lights: [] }; }
  });
  ipcMain.handle('lights:add-hue-light', (_e, bridgeIp: string, hueLightId: string, name: string) => {
    try {
      const device = lights.addHueLightDevice(bridgeIp, hueLightId, name);
      reportLightDevicesNow();
      return { ok: true, device };
    } catch (err: any) { return { ok: false, error: err?.message || 'Failed to add that light' }; }
  });
  ipcMain.handle('lights:remove-device', (_e, id: string) => { lights.removeDevice(id); reportLightDevicesNow(); });
  ipcMain.handle('lights:rename-device', (_e, id: string, name: string) => { lights.renameDevice(id, name); reportLightDevicesNow(); });
  ipcMain.handle('lights:set-state', async (_e, target: string, patch: { on?: boolean; brightness?: number; color?: string }) => {
    try { await lights.setDeviceState(target, patch); return { ok: true }; }
    catch (err: any) { return { ok: false, error: err?.message || 'Failed to update light' }; }
  });

  // ----- Light Scenes (2026-10-18) — see electron/light-scenes.ts -----
  ipcMain.handle('lights:list-scenes', () => lightScenes.listScenes());
  ipcMain.handle('lights:get-active-scene-id', () => lightScenes.getActiveSceneId());
  ipcMain.handle('lights:save-scene', (_e, scene) => { const s = lightScenes.saveScene(scene); reportLightScenesNow(); return s; });
  ipcMain.handle('lights:delete-scene', (_e, id: string) => { lightScenes.deleteScene(id); reportLightScenesNow(); });
  ipcMain.handle('lights:set-active-scene', (_e, id: string) => lightScenes.setActiveScene(id));

  // ----- Light Reactions (2026-10-18) — see electron/light-reactions.ts -----
  ipcMain.handle('lights:list-reactions', () => lightReactions.listReactions());
  ipcMain.handle('lights:save-reaction', (_e, reaction) => { const r = lightReactions.saveReaction(reaction); reportLightReactionsNow(); return r; });
  ipcMain.handle('lights:delete-reaction', (_e, id: string) => { lightReactions.deleteReaction(id); reportLightReactionsNow(); });
  ipcMain.handle('lights:fire-reaction', (_e, id: string) => lightReactions.fireReaction(id));
  ipcMain.handle('lights:stop-reaction', (_e, id: string) => lightReactions.stopReaction(id));
  ipcMain.handle('lights:list-running-reactions', () => lightReactions.listRunningReactionIds());
}

/** Pulse Engine events. Returns whether the event was one of these. */
export function handleLightEvent(event: unknown, payload: any): boolean {
  // light.setState (2026-10-15) — the light_set_state Pulse Engine action's
  // own broadcast: payload.target is a specific configured light's id, or
  // 'all'; payload.on/brightness/color are each optional (only the fields
  // a rule actually set get applied — see lights-manager.ts's setDeviceState).
  // Same fire-and-forget, no-devices-configured-is-a-silent-no-op shape as
  // every other desktop-app-only action.
  if (event === 'light.setState' && payload) {
    const { target, on, brightness, color, momentary, holdMs, holdId } = payload;
    if (momentary) {
      lights
        .setDeviceStateMomentary(target || 'all', { on, brightness, color }, { holdMs: Math.max(50, Number(holdMs) || 1500), holdId })
        .catch((err) => console.error('[lights] Pulse Engine momentary light update failed', err?.message || err));
    } else {
      lights
        .setDeviceState(target || 'all', { on, brightness, color })
        .catch((err) => console.error('[lights] Pulse Engine light update failed', err?.message || err));
    }
    return true;
  }
  // light.revertHold (2026-10-22) — the server's authoritative "it's safe
  // to revert now" signal for a momentary hold that's waiting on a paired
  // TTS/sound effect to actually finish (Chat Bot Commands' "Duration"
  // field) rather than a fixed local timer alone. See lights-manager.ts's
  // setDeviceStateMomentary for the full reasoning.
  if (event === 'light.revertHold' && payload?.holdId) {
    lights.revertHold(payload.holdId);
    return true;
  }
  // light.fireReaction (2026-10-18) — the light_fire_reaction Pulse Engine
  // action's own broadcast: fires one of this app's own saved Light
  // Reactions (electron/light-reactions.ts) by id — plays through its
  // steps, then automatically restores whichever Light Scene is active.
  // Entirely local — the server has no idea what's actually inside a
  // reaction, it only ever relays "fire reaction X."
  if (event === 'light.fireReaction' && payload?.reactionId) {
    const fired = lightReactions.fireReaction(payload.reactionId);
    if (!fired.ok) console.warn('[light-reactions] rule fired a reaction that could not play —', fired.error);
    return true;
  }
  // light.setScene (2026-10-18) — the light_set_scene Pulse Engine action's
  // own broadcast: makes one of this app's own saved Light Scenes the new
  // baseline and applies it immediately (e.g. "when stream starts, switch
  // to the Cozy scene"). setAsDefault (2026-10-27, direct request — the
  // Stream Deck plugin's own new "Set Light Scene" button wanted a way to
  // apply a scene WITHOUT making it the new baseline, e.g. a quick one-off
  // look that should still revert to the real default afterward) defaults
  // to true so every rule saved before this field existed keeps its
  // original, only-ever-had-one-behavior — applyScene (no payload, see
  // electron/light-scenes.ts) is the new temporary-only path.
  if (event === 'light.setScene' && payload?.sceneId) {
    if (payload.setAsDefault === false) lightScenes.applyScene(payload.sceneId).catch(() => {});
    else lightScenes.setActiveScene(payload.sceneId).catch(() => {});
    return true;
  }
  return false;
}
