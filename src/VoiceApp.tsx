// src/VoiceApp.tsx — Voice Commands' mic capture (2026-10-23 rewrite,
// Whisper-WASM -> Vosk). This hidden, never-shown window now does ONLY mic
// capture — `getUserMedia` is a renderer-only browser API, which is the one
// reason any of this still needs to run in a renderer at all. Every bit of
// actual recognition (Vosk, grammar/word-list, confidence, partial results)
// now runs in electron/voiceCommands.ts, in the main process — see that
// file's own header for why that's both possible and a better fit now that
// the engine is a real native module instead of a WASM model.
//
// Captures raw 16kHz mono PCM and streams it to the main process as fast as
// it's produced — Vosk has a genuine streaming API (unlike Whisper, which
// needed a complete buffer), so there's no more "record N seconds, then
// transcribe" chunking at all; recognition runs continuously as audio
// arrives.
import { useEffect } from 'react';

const SAMPLE_RATE = 16000;
// 4096 samples @ 16kHz ≈ 256ms per frame — small enough to keep partial
// results feeling responsive, large enough not to flood IPC with overhead.
const BUFFER_SIZE = 4096;

declare global {
  interface Window {
    kickpulseVoice?: {
      onSetInputDevice: (cb: (deviceId: string | null) => void) => () => void;
      sendAudioFrame: (frame: ArrayBuffer) => void;
      reportMicError: (message: string | null) => void;
    };
  }
}

function micProblem(err: unknown): string {
  switch ((err as DOMException)?.name) {
    case 'NotFoundError': return 'No microphone found. Plug one in and it will start by itself.';
    case 'NotAllowedError': return 'Windows is blocking the microphone. Turn on "Let desktop apps access your microphone" in Settings > Privacy & security > Microphone.';
    default: return "Couldn't open the microphone. Another program may be using it. Trying again every few seconds.";
  }
}

export default function VoiceApp() {
  useEffect(() => {
    let closed = false;
    let wantedId: string | null = null;
    // True while listening through the default mic because the chosen one
    // wasn't there, so plugging it back in switches to it.
    let usingFallback = false;
    // Every start() gets its own number. Anything that finishes late (a slow
    // getUserMedia, an old track ending) compares against it and gives up.
    let run = 0;
    let stopCapture: (() => void) | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | undefined;

    const openMic = async (deviceId: string | null) => navigator.mediaDevices.getUserMedia({
      audio: {
        ...(deviceId ? { deviceId: { exact: deviceId } } : {}),
        // autoGainControl defaults to true in Chromium, which on Windows
        // doesn't just adjust gain internally — it drives the real OS-level
        // mic volume slider down in real time while you talk (confirmed via
        // a live Core Audio volume monitor: smooth decay matching exactly
        // when this window's capture was active). Explicitly off.
        autoGainControl: false,
      },
    });

    const start = async () => {
      const mine = ++run;
      clearTimeout(retryTimer);
      stopCapture?.();
      stopCapture = null;

      let stream: MediaStream;
      try {
        usingFallback = false;
        try {
          stream = await openMic(wantedId);
        } catch (err) {
          const name = (err as DOMException)?.name;
          if (!wantedId || (name !== 'NotFoundError' && name !== 'OverconstrainedError')) throw err;
          console.warn('[voice] the chosen mic is not available, using the default one');
          stream = await openMic(null);
          usingFallback = true;
        }
      } catch (err) {
        if (closed || mine !== run) return;
        console.error('[voice] mic capture failed, trying again shortly', err);
        window.kickpulseVoice?.reportMicError(micProblem(err));
        retryTimer = setTimeout(start, 5000);
        return;
      }
      if (closed || mine !== run) { stream.getTracks().forEach((t) => t.stop()); return; }
      window.kickpulseVoice?.reportMicError(null);

      // Requesting the AudioContext itself at 16kHz makes Chromium's own
      // internal resampler convert from whatever the mic's native rate is
      // (commonly 44.1k/48k) down to exactly what Vosk expects — simpler
      // and higher quality than a hand-rolled decimation step.
      const audioCtx = new AudioContext({ sampleRate: SAMPLE_RATE });
      const source = audioCtx.createMediaStreamSource(stream);
      // ScriptProcessorNode is deprecated in favor of AudioWorklet, but
      // this is a hidden, internal, never-rendered window with no UI
      // thread contention to worry about — the simpler inline API is
      // fine here and avoids needing a separate worklet module file.
      const processor = audioCtx.createScriptProcessor(BUFFER_SIZE, 1, 1);
      processor.onaudioprocess = (e) => {
        const floatData = e.inputBuffer.getChannelData(0);
        const pcm = new Int16Array(floatData.length);
        for (let i = 0; i < floatData.length; i++) {
          const s = Math.max(-1, Math.min(1, floatData[i]));
          pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
        }
        window.kickpulseVoice?.sendAudioFrame(pcm.buffer);
      };
      source.connect(processor);
      // A ScriptProcessorNode only fires onaudioprocess while connected
      // all the way to a real destination — connecting to a muted gain
      // node (rather than audioCtx.destination directly) avoids actually
      // playing the mic audio back out loud while still keeping the
      // processing graph alive.
      const silentGain = audioCtx.createGain();
      silentGain.gain.value = 0;
      processor.connect(silentGain);
      silentGain.connect(audioCtx.destination);

      // Fires when the mic is unplugged or its driver restarts, not when we
      // stop the track ourselves.
      stream.getAudioTracks()[0]?.addEventListener('ended', () => {
        if (closed || mine !== run) return;
        retryTimer = setTimeout(start, 1000);
      });

      stopCapture = () => {
        processor.onaudioprocess = null;
        processor.disconnect();
        source.disconnect();
        audioCtx.close().catch(() => {});
        stream.getTracks().forEach((t) => t.stop());
      };
    };

    const onDeviceChange = async () => {
      if (!usingFallback || !wantedId) return;
      const list = await navigator.mediaDevices.enumerateDevices().catch(() => []);
      if (!closed && usingFallback && list.some((d) => d.kind === 'audioinput' && d.deviceId === wantedId)) start();
    };
    navigator.mediaDevices.addEventListener('devicechange', onDeviceChange);

    // The chosen mic arrives from the main process right after this page
    // loads. Wait for it so we don't open the wrong mic first, but not
    // forever.
    const firstStart = setTimeout(start, 1500);
    const unsubscribe = window.kickpulseVoice?.onSetInputDevice((deviceId) => {
      clearTimeout(firstStart);
      if (run > 0 && deviceId === wantedId) return;
      wantedId = deviceId;
      start();
    });

    return () => {
      closed = true;
      clearTimeout(firstStart);
      clearTimeout(retryTimer);
      unsubscribe?.();
      navigator.mediaDevices.removeEventListener('devicechange', onDeviceChange);
      stopCapture?.();
    };
  }, []);

  // Nothing is ever rendered — this window is never shown.
  return null;
}
