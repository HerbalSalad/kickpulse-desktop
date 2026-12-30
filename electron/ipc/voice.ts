// electron/ipc/voice.ts — the Voice Commands page's calls. See
// electron/voice-window.ts (the hidden window that captures the mic) and
// electron/voiceCommands.ts (the recognition engine, in this process).
import { ipcMain } from 'electron';
import { reportVoiceEnabled } from '../api';
import { loadConfig, saveConfig } from '../store';
import {
  startVoiceListening, stopVoiceListening, setVoiceInputDevice, isVoiceListening, registerVoiceIpc,
} from '../voice-window';
import {
  getHeardLog, getCachedPhrases, getLivePartialText, invalidateRecognizer, ensureModelDownloaded,
  isModelReady,
} from '../voiceCommands';
import { configureWhisperCaptions, setWhisperCaptionsEnabled, setCompareModeEnabled, getCompareLog } from '../whisperCaptions';
import { isWhisperModelReady, downloadWhisperModel, type WhisperModelKey } from '../whisperModels';

// setVoiceEnabled — extracted from the 'voice:set-enabled' IPC handler
// (2026-10-27) so the new voice.setEnabled WS case (the Stream Deck plugin's
// own "Toggle Voice Commands" button, routed through the same WS hub every
// other remote-control action already uses) can share the exact same
// enable/disable logic, including the "model not downloaded yet" guard,
// instead of a second, drifting copy of it.
export function setVoiceEnabled(enabled: boolean): { ok: boolean; needsModelDownload?: boolean } {
  if (enabled && !isModelReady()) {
    return { ok: false, needsModelDownload: true };
  }
  saveConfig({ voiceEnabled: enabled });
  if (enabled) startVoiceListening(loadConfig().voiceInputDeviceId);
  else stopVoiceListening();
  reportVoiceEnabledNow();
  return { ok: true };
}

// reportVoiceEnabledNow — tells the website whether Voice Commands is
// actually on right now, so the Stream Deck plugin's own Voice Commands
// button can show a real green/red fill instead of guessing. Called right
// here (covers both the IPC handler and the voice.setEnabled WS case, since
// both already funnel through setVoiceEnabled above), plus once at startup
// and on the same periodic interval the light/OBS/Meld state reports
// already use, same reasoning as those: an open-but-idle app shouldn't look
// stale to the website just because nothing happened to toggle in a while.
export function reportVoiceEnabledNow(): void {
  const apiKey = loadConfig().apiKey;
  if (!apiKey) return;
  reportVoiceEnabled(apiKey, loadConfig().voiceEnabled).catch(() => {});
}

/** Picks up where the last session left off. */
export function resumeVoice(): void {
  if (loadConfig().voiceEnabled && isModelReady()) startVoiceListening(loadConfig().voiceInputDeviceId);
  reportVoiceEnabledNow();
}

export function registerVoiceSettingsIpc(): void {
  registerVoiceIpc();
  ipcMain.handle('voice:get-settings', () => {
    const cfg = loadConfig();
    return {
      enabled: cfg.voiceEnabled, inputDeviceId: cfg.voiceInputDeviceId,
      strictVocabulary: cfg.voiceStrictVocabulary,
      recognitionWords: cfg.voiceRecognitionWords, liveCaptionsEnabled: cfg.voiceLiveCaptionsEnabled,
      captionsModel: cfg.voiceCaptionsModel,
    };
  });
  ipcMain.handle('voice:set-enabled', (_e, enabled: boolean) => setVoiceEnabled(enabled));
  ipcMain.handle('voice:set-input-device', (_e, deviceId: string | null) => {
    saveConfig({ voiceInputDeviceId: deviceId });
    if (isVoiceListening()) setVoiceInputDevice(deviceId);
    return { ok: true };
  });
  ipcMain.handle('voice:set-strict-vocabulary', (_e, strict: boolean) => {
    saveConfig({ voiceStrictVocabulary: strict });
    invalidateRecognizer();
    return { ok: true };
  });
  ipcMain.handle('voice:set-recognition-words', (_e, words: string[]) => {
    saveConfig({ voiceRecognitionWords: words });
    invalidateRecognizer();
    return { ok: true };
  });
  ipcMain.handle('voice:set-live-captions-enabled', (_e, enabled: boolean) => {
    saveConfig({ voiceLiveCaptionsEnabled: enabled });
    setWhisperCaptionsEnabled(enabled);
    return { ok: true };
  });
  ipcMain.handle('voice:is-model-ready', () => isModelReady());
  ipcMain.handle('voice:download-model', async (e) => {
    try {
      await ensureModelDownloaded((pct) => e.sender.send('voice:download-progress', pct));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  // ----- Live Captions model (whisper.cpp, separate from Voice Commands'
  // own Vosk model above — see electron/whisperCaptions.ts) -----
  ipcMain.handle('voice:set-captions-model', (_e, key: WhisperModelKey) => {
    saveConfig({ voiceCaptionsModel: key });
    configureWhisperCaptions(key);
    return { ok: true };
  });
  ipcMain.handle('voice:is-whisper-model-ready', (_e, key: WhisperModelKey) => isWhisperModelReady(key));
  ipcMain.handle('voice:download-whisper-model', async (e, key: WhisperModelKey) => {
    try {
      await downloadWhisperModel(key, (pct) => e.sender.send('voice:download-whisper-progress', pct));
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  });
  ipcMain.handle('voice:get-heard-log', () => getHeardLog());
  ipcMain.handle('voice:get-live-partial', () => getLivePartialText());
  ipcMain.handle('voice:get-phrases', () => getCachedPhrases());

  // Live model comparison monitor (2026-11-06, direct request: "I want to
  // see the live monitor... able to actively test without pressing some
  // stupid button") — once switched on, every real spoken utterance runs
  // through BOTH whisper.cpp caption models continuously; the renderer
  // polls getCompareLog() the same way it already polls getHeardLog()/
  // getLivePartial() for Voice Commands' own live monitor. Needs the mic
  // actually flowing (electron/voice-window.ts), which otherwise only
  // happens while Voice Commands itself is on — so turning this on starts
  // listening if it wasn't already running, and turning it off only stops
  // listening if Voice Commands itself isn't also relying on it.
  ipcMain.handle('voice:set-compare-mode', (_e, enabled: boolean) => {
    if (enabled) {
      const missing = (['base', 'small'] as WhisperModelKey[]).filter((k) => !isWhisperModelReady(k));
      if (missing.length) return { ok: false, error: 'missing-models', missing };
    }
    setCompareModeEnabled(enabled);
    const shouldListen = enabled || loadConfig().voiceEnabled;
    if (shouldListen && !isVoiceListening()) startVoiceListening(loadConfig().voiceInputDeviceId);
    else if (!shouldListen && isVoiceListening()) stopVoiceListening();
    return { ok: true };
  });
  ipcMain.handle('voice:get-compare-log', () => getCompareLog());
}
