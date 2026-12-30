// electron/ipc/broadcast.ts — everything between the app and OBS, Obzidian
// and Meld Studio: the Broadcast Software page's calls, the Pulse Engine
// events that control them, and telling the website what's available in each
// so its rule editor can offer real pickers.
import { ipcMain } from 'electron';
import {
  reportObsState, reportObsSources, reportObsFilters,
  reportObzidianState, reportObzidianSources, reportObzidianFilters,
  reportMeldState, reportMeldLayers, reportMeldEffects,
} from '../api';
import { client as obs } from '../obs-client';
import { client as obzidian } from '../obzidian-client';
import * as meld from '../meld-client';
import { loadConfig, saveConfig } from '../store';
import type { DesktopConfig } from '../types';
import { attempt } from './attempt';

/** Tells the website what's currently available in OBS/Obzidian/Meld, for
 *  Pulse Engine's pickers. Every tiny status change lands here (a stream
 *  timer, a scene switch), so it waits for things to settle and only sends a
 *  list that's actually different. `force` re-sends everything — the website
 *  forgets lists after 10 minutes without a report. */
function createReporter<S>(getStatus: () => S, lists: { pick: (s: S) => any[]; send: (apiKey: string, list: any[]) => Promise<unknown> }[]) {
  const lastSent = lists.map(() => '');
  let timer: NodeJS.Timeout | undefined;
  const flush = () => {
    const apiKey = loadConfig().apiKey;
    if (!apiKey) return;
    lists.forEach(({ pick, send }, i) => {
      const list = pick(getStatus());
      const key = JSON.stringify(list);
      if (key === lastSent[i]) return;
      lastSent[i] = key;
      // Best effort — the website's picker just stays stale a bit longer.
      send(apiKey, list).catch(() => { if (lastSent[i] === key) lastSent[i] = ''; });
    });
  };
  return (force = false) => {
    if (force) lastSent.fill('');
    clearTimeout(timer);
    timer = setTimeout(flush, 500);
  };
}

const sceneNames = (s: { scenes: { sceneName: string }[] }) => s.scenes.map(({ sceneName }) => ({ sceneName }));
const reportObs = createReporter(obs.getStatus, [
  { pick: sceneNames, send: reportObsState },
  { pick: (s) => s.sources, send: reportObsSources },
  { pick: (s) => s.filters, send: reportObsFilters },
]);
const reportObzidian = createReporter(obzidian.getStatus, [
  { pick: sceneNames, send: reportObzidianState },
  { pick: (s) => s.sources, send: reportObzidianSources },
  { pick: (s) => s.filters, send: reportObzidianFilters },
]);
const reportMeld = createReporter(meld.getMeldStatus, [
  { pick: (s) => s.scenes, send: reportMeldState },
  { pick: (s) => s.layers, send: reportMeldLayers },
  { pick: (s) => s.effects, send: reportMeldEffects },
]);

export function reportBroadcast(): void {
  reportObs(true);
  reportObzidian(true);
  reportMeld(true);
}

// OBS and Obzidian speak the same protocol on the same default port, so
// connecting both to one address would drive one program twice — two "start
// stream" commands for every trigger.
function sameAddress(a: string, b: string): boolean {
  const key = (raw: string) => {
    try {
      const u = new URL(raw);
      return `${u.hostname.replace('localhost', '127.0.0.1')}:${u.port}`;
    } catch { return raw; }
  };
  return key(a) === key(b);
}

function setAutoConnect(patch: Partial<DesktopConfig['broadcastAutoConnect']>): void {
  saveConfig({ broadcastAutoConnect: { ...loadConfig().broadcastAutoConnect, ...patch } });
}

/** The page's calls for OBS or Obzidian, which are the same apart from the name. */
function registerObsProtocolIpc(id: 'obs' | 'obzidian', name: string): void {
  const [client, other] = id === 'obs' ? [obs, obzidian] : [obzidian, obs];
  const otherId = id === 'obs' ? 'obzidian' : 'obs';
  const sharesAddress = () => sameAddress(loadConfig().obsUrl, loadConfig().obzidianUrl);

  ipcMain.handle(`${id}:get-status`, () => client.getStatus());
  ipcMain.handle(`${id}:connect`, async (_e, url: string, password: string) => {
    saveConfig(id === 'obs' ? { obsUrl: url, obsPassword: password } : { obzidianUrl: url, obzidianPassword: password });
    try {
      // Whichever was just connected on purpose takes over a shared address;
      // the other stops trying to use it.
      if (sharesAddress()) await other.disconnect();
      await client.connect(url, password);
      setAutoConnect({ [id]: true, ...(sharesAddress() ? { [otherId]: false } : {}) });
      return { ok: true };
    } catch (err: any) {
      // `code` is the WebSocket close code. 4009 is a wrong password, the one
      // failure the page explains separately.
      return { ok: false, error: err?.message || `Failed to connect to ${name}`, code: typeof err?.code === 'number' ? err.code : undefined };
    }
  });
  ipcMain.handle(`${id}:disconnect`, () => { setAutoConnect({ [id]: false }); return client.disconnect(); });
  ipcMain.handle(`${id}:switch-scene`, (_e, sceneName: string) => attempt(() => client.switchScene(sceneName), 'Failed to switch scene'));
  ipcMain.handle(`${id}:get-scene-items`, (_e, sceneName: string) => client.getSceneItems(sceneName));
  ipcMain.handle(`${id}:toggle-source`, (_e, sceneName: string, sceneItemId: number | string, enabled: boolean) =>
    attempt(() => client.setSceneItemEnabled(sceneName, sceneItemId, enabled), 'Failed to toggle source'));
  // The resulting streaming/recording state arrives with the next status update.
  ipcMain.handle(`${id}:start-stream`, () => attempt(() => client.startStream(), 'Failed to start streaming'));
  ipcMain.handle(`${id}:stop-stream`, () => attempt(() => client.stopStream(), 'Failed to stop streaming'));
  ipcMain.handle(`${id}:start-record`, () => attempt(() => client.startRecord(), 'Failed to start recording'));
  ipcMain.handle(`${id}:stop-record`, () => attempt(() => client.stopRecord(), 'Failed to stop recording'));
}

function registerMeldIpc(): void {
  ipcMain.handle('meld:get-status', () => meld.getMeldStatus());
  ipcMain.handle('meld:connect', (_e, url: string) => {
    saveConfig({ meldUrl: url });
    return attempt(async () => { await meld.connectMeld(url); setAutoConnect({ meld: true }); }, "Couldn't reach Meld Studio");
  });
  ipcMain.handle('meld:disconnect', () => { setAutoConnect({ meld: false }); return meld.disconnectMeld(); });
  ipcMain.handle('meld:switch-scene', (_e, sceneId: string) => attempt(() => meld.switchScene(sceneId), 'Failed to switch scene'));
  ipcMain.handle('meld:toggle-layer', (_e, sceneId: string, layerId: string) => attempt(() => meld.toggleLayer(sceneId, layerId), 'Failed to toggle layer'));
  ipcMain.handle('meld:set-layer-visible', (_e, layerId: string, visible: boolean) =>
    attempt(() => meld.setLayerVisible(layerId, visible), 'Failed to set layer visibility'));
  ipcMain.handle('meld:start-stream', () => attempt(() => meld.startStream(), 'Failed to start streaming'));
  ipcMain.handle('meld:stop-stream', () => attempt(() => meld.stopStream(), 'Failed to stop streaming'));
  ipcMain.handle('meld:start-record', () => attempt(() => meld.startRecord(), 'Failed to start recording'));
  ipcMain.handle('meld:stop-record', () => attempt(() => meld.stopRecord(), 'Failed to stop recording'));
}

/** `send` delivers to the main window, if it's open. */
export function registerBroadcastIpc(send: (channel: string, data: unknown) => void): void {
  registerObsProtocolIpc('obs', 'OBS');
  registerObsProtocolIpc('obzidian', 'Obzidian');
  registerMeldIpc();
  // Empty lists are reported on disconnect too, deliberately: a stale scene
  // list on the website is worse than none.
  obs.onStatusChange((status) => { send('obs-status-update', status); reportObs(); });
  obzidian.onStatusChange((status) => { send('obzidian-status-update', status); reportObzidian(); });
  meld.onMeldStatusChange((status) => { send('meld-status-update', status); reportMeld(); });
}

/** Keeps trying until each program is opened, so it doesn't matter which was
 *  started first. Which ones: whatever was last connected and not explicitly
 *  disconnected (default OBS + Meld). */
export function autoConnectBroadcast(): void {
  const cfg = loadConfig();
  const auto = cfg.broadcastAutoConnect;
  if (auto.obs && cfg.obsUrl) obs.connectInBackground(cfg.obsUrl, cfg.obsPassword);
  if (auto.obzidian && cfg.obzidianUrl && !(auto.obs && sameAddress(cfg.obsUrl, cfg.obzidianUrl))) {
    obzidian.connectInBackground(cfg.obzidianUrl, cfg.obzidianPassword);
  }
  if (auto.meld && cfg.meldUrl) meld.connectMeldInBackground(cfg.meldUrl);
}

export function disconnectBroadcast(): void {
  obs.disconnect().catch(() => {});
  obzidian.disconnect().catch(() => {});
  meld.disconnectMeld().catch(() => {});
}

// ----- Pulse Engine events -----
// Sent by the website when a rule fires. There's nowhere to report a failure
// back to, so it's only logged. For toggles, a missing visible/enabled means
// "flip it"; the website sends a second event to end a momentary one.
interface BroadcastEvent {
  needs?: string[]; // ignored without these
  run: (p: any) => Promise<unknown>;
}

const obsProtocolEvents = (client: typeof obs): Record<string, BroadcastEvent> => ({
  switchScene: { needs: ['sceneName'], run: (p) => client.switchScene(p.sceneName) },
  toggleSource: { needs: ['sceneName', 'sourceName'], run: (p) => client.toggleSourceVisible(p.sceneName, p.sourceName, p.visible) },
  toggleFilter: { needs: ['sourceName', 'filterName'], run: (p) => client.toggleSourceFilterEnabled(p.sourceName, p.filterName, p.enabled) },
  startStream: { run: () => client.startStream() },
  stopStream: { run: () => client.stopStream() },
});

const EVENTS: Record<string, Record<string, BroadcastEvent>> = {
  obs: {
    ...obsProtocolEvents(obs),
    startRecord: { run: () => obs.startRecord() },
    stopRecord: { run: () => obs.stopRecord() },
    startReplayBuffer: { run: () => obs.startReplayBuffer() },
    stopReplayBuffer: { run: () => obs.stopReplayBuffer() },
    saveReplayBuffer: { run: () => obs.saveReplayBuffer() },
    // Aitum Vertical is an OBS plugin with its own replay buffer. Obzidian
    // has no equivalent.
    startAitumBacktrack: { run: () => obs.startAitumBacktrack() },
    stopAitumBacktrack: { run: () => obs.stopAitumBacktrack() },
    saveAitumBacktrack: { run: () => obs.saveAitumBacktrack() },
  },
  obzidian: {
    ...obsProtocolEvents(obzidian),
    // canvasKey picks the Horizontal or Vertical canvas. Without one,
    // Obzidian uses whichever is active.
    startRecord: { run: (p) => obzidian.startRecord(p.canvasKey) },
    stopRecord: { run: (p) => obzidian.stopRecord(p.canvasKey) },
    startReplayBuffer: { run: (p) => obzidian.startReplayBuffer(p.canvasKey) },
    stopReplayBuffer: { run: (p) => obzidian.stopReplayBuffer(p.canvasKey) },
    saveReplayBuffer: { run: (p) => obzidian.saveReplayBuffer(p.canvasKey) },
  },
  meld: {
    switchScene: { needs: ['sceneId'], run: (p) => meld.switchScene(p.sceneId) },
    toggleLayer: { needs: ['sceneId', 'layerId'], run: (p) => meld.toggleLayer(p.sceneId, p.layerId) },
    toggleEffect: { needs: ['sceneId', 'layerId', 'effectId'], run: (p) => meld.toggleEffect(p.sceneId, p.layerId, p.effectId, p.enabled) },
    startStream: { run: () => meld.startStream() },
    stopStream: { run: () => meld.stopStream() },
    startRecord: { run: () => meld.startRecord() },
    stopRecord: { run: () => meld.stopRecord() },
    // Meld's equivalent of saving a replay buffer.
    recordClip: { run: (p) => meld.recordClip(p.duration) },
    replayShow: { run: () => meld.showReplay() },
    replayDismiss: { run: () => meld.dismissReplay() },
  },
};

/** Returns whether the event was one of these. */
export function handleBroadcastEvent(event: unknown, payload: any): boolean {
  const [program, action] = String(event).split('.');
  const handler = Object.hasOwn(EVENTS, program) && Object.hasOwn(EVENTS[program], action) ? EVENTS[program][action] : null;
  if (!handler) return false;
  const p = payload ?? {};
  if (handler.needs?.some((key) => !p[key])) return true;
  handler.run(p).catch((err) => console.error(`[${program}] Pulse Engine ${action} failed`, err?.message || err));
  return true;
}
