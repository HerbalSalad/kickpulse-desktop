// Every Pulse Engine event for OBS/Obzidian/Meld must reach the right
// command, on the right program, with the right values.
import { beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => {
  const calls: unknown[][] = [];
  const recorder = (program: string) => new Proxy({}, {
    has: () => true,
    get: (_t, name) => (name === 'then' || typeof name === 'symbol' ? undefined
      : (...args: unknown[]) => { calls.push([program, name, ...args.filter((a) => a !== undefined)]); return Promise.resolve(); }),
  });
  return { calls, obs: recorder('obs'), obzidian: recorder('obzidian'), meld: recorder('meld') };
});
vi.mock('electron', () => ({ ipcMain: { handle: () => {} } }));
vi.mock('../store', () => ({ loadConfig: () => ({}), saveConfig: () => {} }));
vi.mock('../api', () => new Proxy({}, { has: () => true, get: (_t, n) => (n === 'then' ? undefined : async () => {}) }));
vi.mock('../obs-client', () => ({ client: h.obs }));
vi.mock('../obzidian-client', () => ({ client: h.obzidian }));
vi.mock('../meld-client', () => h.meld);

import { handleBroadcastEvent } from './broadcast';

beforeEach(() => { h.calls.length = 0; });

const none = undefined;
test.each<[string, unknown, unknown[]]>([
  ...['obs', 'obzidian'].flatMap((p): [string, unknown, unknown[]][] => [
    [`${p}.switchScene`, { sceneName: 'Game' }, [p, 'switchScene', 'Game']],
    [`${p}.toggleSource`, { sceneName: 'Game', sourceName: 'Cam', visible: false }, [p, 'toggleSourceVisible', 'Game', 'Cam', false]],
    [`${p}.toggleFilter`, { sourceName: 'Cam', filterName: 'Blur', enabled: true }, [p, 'toggleSourceFilterEnabled', 'Cam', 'Blur', true]],
    [`${p}.startStream`, none, [p, 'startStream']],
    [`${p}.stopStream`, none, [p, 'stopStream']],
    [`${p}.startRecord`, none, [p, 'startRecord']],
    [`${p}.stopRecord`, none, [p, 'stopRecord']],
    [`${p}.startReplayBuffer`, none, [p, 'startReplayBuffer']],
    [`${p}.stopReplayBuffer`, none, [p, 'stopReplayBuffer']],
    [`${p}.saveReplayBuffer`, none, [p, 'saveReplayBuffer']],
  ]),
  ['obs.startAitumBacktrack', none, ['obs', 'startAitumBacktrack']],
  ['obs.stopAitumBacktrack', none, ['obs', 'stopAitumBacktrack']],
  ['obs.saveAitumBacktrack', none, ['obs', 'saveAitumBacktrack']],
  ['obzidian.startRecord', { canvasKey: 'vertical' }, ['obzidian', 'startRecord', 'vertical']],
  ['obzidian.saveReplayBuffer', { canvasKey: 'vertical' }, ['obzidian', 'saveReplayBuffer', 'vertical']],
  ['meld.switchScene', { sceneId: 's' }, ['meld', 'switchScene', 's']],
  ['meld.toggleLayer', { sceneId: 's', layerId: 'l' }, ['meld', 'toggleLayer', 's', 'l']],
  ['meld.toggleEffect', { sceneId: 's', layerId: 'l', effectId: 'e', enabled: false }, ['meld', 'toggleEffect', 's', 'l', 'e', false]],
  ['meld.startStream', none, ['meld', 'startStream']],
  ['meld.stopStream', none, ['meld', 'stopStream']],
  ['meld.startRecord', none, ['meld', 'startRecord']],
  ['meld.stopRecord', none, ['meld', 'stopRecord']],
  ['meld.recordClip', { duration: 30 }, ['meld', 'recordClip', 30]],
  ['meld.replayShow', none, ['meld', 'showReplay']],
  ['meld.replayDismiss', none, ['meld', 'dismissReplay']],
])('%s %o', (event, payload, call) => {
  expect(handleBroadcastEvent(event, payload)).toBe(true);
  expect(h.calls).toEqual([call]);
});

test('events missing what they need do nothing; other events are left for the rest of the app', () => {
  expect(handleBroadcastEvent('obs.switchScene', {})).toBe(true);
  for (const other of ['obs.nope', 'light.setState', 'constructor.name', 'follow', undefined]) {
    expect(handleBroadcastEvent(other, {})).toBe(false);
  }
  expect(h.calls).toEqual([]);
});
