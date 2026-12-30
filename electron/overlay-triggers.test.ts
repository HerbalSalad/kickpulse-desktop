import { afterEach, beforeEach, expect, test, vi } from 'vitest';
import { createJumpscareSceneGuard, silenceScene } from './overlay-triggers';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

test('a meter jumpscare that also names its scene leaves the playing to that message', () => {
  const play = vi.fn();
  const guard = createJumpscareSceneGuard(play);
  guard.jumpscare('a');
  vi.advanceTimersByTime(100);
  guard.sceneAskedFor('a');
  vi.advanceTimersByTime(5000);
  expect(play).not.toHaveBeenCalled();
});

test('a jumpscare on its own still plays the scene, once', () => {
  const play = vi.fn();
  const guard = createJumpscareSceneGuard(play);
  guard.jumpscare('a');
  guard.sceneAskedFor('b');
  vi.advanceTimersByTime(5000);
  expect(play.mock.calls).toEqual([['a']]);
  guard.jumpscare('a');
  vi.advanceTimersByTime(5000);
  expect(play).toHaveBeenCalledTimes(2);
});

test('silencing a scene turns off every sound and changes nothing else', () => {
  const scene = {
    id: 's', name: 'S', duration: 4, soundUrl: 'x.mp3', soundVolume: 80,
    background: { type: 'media', mediaUrl: 'bg.mp4', mediaVolume: 60 },
    elements: [{ id: '1', type: 'media', url: 'v.mp4', volume: 100 }, { id: '2', type: 'text', template: 'hi' }],
  };
  const before = JSON.stringify(scene);
  expect(silenceScene(scene)).toEqual({
    ...scene, soundUrl: '',
    background: { ...scene.background, mediaVolume: 0 },
    elements: [{ ...scene.elements[0], volume: 0 }, scene.elements[1]],
  });
  expect(JSON.stringify(scene)).toBe(before);
  expect(silenceScene({ id: 'x', name: 'bare' })).toEqual({ id: 'x', name: 'bare', soundUrl: '' });
});
