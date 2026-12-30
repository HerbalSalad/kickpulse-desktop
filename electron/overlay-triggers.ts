// Decides what a live trigger does on the desktop overlay. No Electron in
// here, so it can be tested on its own.
import type { SceneSummary } from './types';

/** The same scene with every sound off: its own sound, and any video in it. */
export function silenceScene(scene: SceneSummary): SceneSummary {
  const { background, elements } = scene as { background?: object; elements?: { type?: string }[] };
  return {
    ...scene,
    soundUrl: '',
    ...(background ? { background: { ...background, mediaVolume: 0 } } : {}),
    ...(elements ? { elements: elements.map((el) => (el.type === 'media' ? { ...el, volume: 0 } : el)) } : {}),
  };
}

/** A Jumpscare Meter set to play a Scene sends two messages: a bare
 *  "jumpscare" and then "play this scene, set off by this viewer". A Pulse
 *  Engine jumpscare action sends only the first. So the bare one waits a
 *  moment and gives way if the scene is asked for by name; otherwise the
 *  scene would play twice. */
export function createJumpscareSceneGuard(play: (sceneId: string) => void, waitMs = 500) {
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  return {
    jumpscare(sceneId: string): void {
      if (waiting.has(sceneId)) return;
      waiting.set(sceneId, setTimeout(() => { waiting.delete(sceneId); play(sceneId); }, waitMs));
    },
    sceneAskedFor(sceneId: string): void {
      clearTimeout(waiting.get(sceneId));
      waiting.delete(sceneId);
    },
  };
}
