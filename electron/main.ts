// electron/main.ts — app entry point. Creates the always-on overlay window
// (the actual "scares you over your game" mechanism) and the main app
// shell window, starts the local media server, wires up OBS control, and —
// once an API key is saved — connects to KickPulse's WS hub so a real
// jumpscare trigger (chat command, Pulse Engine action, or the meter
// maxing out) plays locally over whatever's on screen.

import { app, BrowserWindow, globalShortcut, ipcMain, dialog, shell } from 'electron';
import path from 'node:path';
import {
  createOverlayWindow, playJumpscare, playScene, setOverlayOptions, showOverlayChat, removeOverlayChat,
  listDisplays, getCurrentDisplay, moveOverlayToDisplay, flashHighlight, watchDisplayChanges,
} from './overlay-window';
import { createJumpscareSceneGuard } from './overlay-triggers';
import { cleanChatOverlay, type ChatOverlayOptions } from './overlay-chat';
import { loadConfig, saveConfig, addLocalMediaItem, removeLocalMediaItem } from './store';
import { connectToKickPulse } from './ws-client';
import type { WsClientHandle } from './ws-client';
import { connectTwitchIrc } from './twitch-irc';
import {
  loginWithKick, loginWithTwitch, getSessionTokens, linkKick, linkTwitch, connectCustomBotKick, connectCustomBotTwitch,
} from './oauth-login';
import type { TwitchIrcHandle } from './twitch-irc';
import {
  pushChatMessage, removeChatMessage, pushEvent, getRecentChat, getRecentEvents, clearAll as clearChatFeed, type ChatFeedMessage,
  summarizeKickEvent, summarizeTwitchEvent, KNOWN_KICK_EVENT_TYPES, KNOWN_TWITCH_EVENT_TYPES,
} from './chat-feed';
import { getKickEmotes } from './kick-emotes';
import {
  getMe, getJumpscareConfig, getScenesConfig, getViewerInfo, getCommunityBanSettings,
  getKickSubscriberBadges, sendKickChatAsUser, sendTwitchChatAsUser, getTwitchEmotes, getYoutubeStatus,
  connectYoutube, connectYoutubeSecondary, disconnectYoutube, disconnectYoutubeSecondary, getTiktokStatus,
  connectTiktok, disconnectTiktok, disconnectTwitchPlatform, getBotIdentityStatus, disconnectBotIdentity,
  getSubscriptionStatus, subscribeEvents, deleteAccount,
} from './api';
import { registerBroadcastIpc, handleBroadcastEvent, reportBroadcast, autoConnectBroadcast, disconnectBroadcast } from './ipc/broadcast';
import { registerLightsIpc, handleLightEvent, reportLights } from './ipc/lights';
import { removeOldCaptionModels } from './voiceModels';
import { registerVoiceSettingsIpc, resumeVoice, reportVoiceEnabledNow, setVoiceEnabled } from './ipc/voice';
import { registerWebsiteIpc, requireApiKey } from './ipc/website';
import { startMediaServer } from './media-server';
import * as lights from './lights-manager';
import * as lightScenes from './light-scenes';
import { createKickClip } from './kick-clip';
import { postClipResult } from './clip-result-report';
import { getKickWebSessionStatus, openKickWebLogin } from './kickWebLogin';
import { isVoiceListening } from './voice-window';
import type {
  JumpscarePayload, DesktopStatus, JumpscareConfigResponse, MediaServerInfo,
  ScenesConfigResponse,
} from './types';
import { initUpdater, getUpdaterStatus, checkForUpdates, installUpdate } from './updater';
import { createTray, showTrayHint, destroyTray } from './tray';

// Single-instance lock (2026-10-27) — found via a real incident, not
// theorized: a voice-triggered "Start Streaming (OBS)" fired THREE nearly
// simultaneous RTMP connect attempts on the same output (confirmed from the
// user's own OBS log — "Cannot apply a new video_t object after the encoder
// has been initialized", repeated 3x within ~470ms), and crashed OBS once.
// This app had no single-instance guard at all — if a second copy is ever
// running (a fresh install launched without quitting the old one first,
// which happened repeatedly this session while testing v0.2.1/0.2.2/0.2.3),
// EACH copy independently connects to both the server's WS hub and the
// SAME local OBS/Meld, so one trigger fires once per running copy, all at
// once. Harmless for an idempotent action (switching to the same scene
// twice is a no-op); genuinely harmful for StartStream specifically, since
// OBS's own stream encoder isn't reentrant — two near-simultaneous start
// calls race directly into the error above. `process.exit(0)` (not just
// `app.quit()`) is deliberate: `app.quit()` only requests a quit, it
// doesn't halt further synchronous module execution, so without the exit
// call this losing instance would still run every side-effecting line below
// (media server, OBS/Meld connections, WS subscribe) before the quit
// actually took effect.
// Windows AppUserModelID (2026-11-01) — without this, Windows attributes
// every notification (the tray's own "still running" balloon included) and
// taskbar grouping to the raw electron.exe binary's own built-in identity,
// which shows up as a generic "Electron" header instead of this app's name
// — direct report, confirmed live against the tray balloon added today.
// Matches package.json's build.appId exactly, same id electron-builder
// bakes into the installed shortcut, so this is correct in both dev and
// the packaged app.
if (process.platform === 'win32') {
  app.setAppUserModelId('com.kickpulse.desktop');
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}
app.on('second-instance', () => {
  // A second launch can land before this one has finished starting.
  app.whenReady().then(createMainWindow);
});

const isDev = !!process.env.VITE_DEV_SERVER_URL;

const TEST_JUMPSCARE_HOTKEY = 'CommandOrControl+Alt+J';
const TEST_SCENE_HOTKEY = 'CommandOrControl+Alt+S';

// A bundled, no-network-dependency demo scene — same "the test button always
// does SOMETHING, even before any real config exists" reasoning
// resolvePayload() already applies to jumpscares. Lets someone try the
// Scenes feature on first run, before ever building a real one on the
// website, and doubles as this app's own end-to-end smoke test for the
// scene renderer itself.
const SAMPLE_SCENE = {
  id: '__sample__', name: 'Sample Scene',
  duration: 5, soundUrl: '', soundVolume: 80,
  sceneEnter: 'zoom', sceneExit: 'fade', sceneEnterSec: 0.5, sceneExitSec: 0.45,
  background: {
    type: 'gradient', color: '0a0a12',
    gradientColors: ['1a0b2e', '0a0a12'], gradientType: 'linear', gradientAngle: 135,
    gradientAnimated: true, gradientSpeed: 10,
    mediaUrl: '', mediaFit: 'cover', accentColor: '00ff9d', dim: 0,
  },
  elements: [
    {
      id: 'e1', type: 'light', x: 30, y: 30, w: 40, h: 40, opacity: 70, visible: true, delay: 0,
      color: '00ff9d', intensity: 80, anim: 'pulse', speed: 2.5, feather: 72,
    },
    {
      id: 'e2', type: 'container', x: 15, y: 55, w: 70, h: 28, opacity: 100, visible: true, delay: 0,
      bgColor: '000000', bgOpacity: 0.55, borderColor: '00ff9d', borderWidth: 2, borderRadius: 16,
      glow: true, glowColor: '00ff9d', glowAmount: 18,
      ambientAnim: 'shine', ambientColor: '00ff9d', ambientSpeed: 2.5,
    },
    {
      id: 'e3', type: 'text', x: 15, y: 58, w: 70, h: 20, opacity: 100, visible: true, delay: 0.1,
      template: '{username} is testing the KickPulse Desktop app!',
      fontFamily: 'Arial', fontSize: 38, color: 'ffffff', variableColor: '00ff9d',
      bgEnabled: false, bgColor: '000000', bgOpacity: 0.55,
      bold: true, italic: false, letterSpacing: 0, textAlign: 'center', padding: 12, borderRadius: 12,
      glowColor: '000000', glowAmount: 10, reveal: 'fade', revealCharsPerSec: 28, cursor: false,
      accents: [{ id: 'a1', type: 'pulse', speed: 2 }],
      variableCase: 'none', variableColorMode: 'solid', variableRainbowSpeed: 2.5,
    },
  ],
};

let mainWindow: BrowserWindow | null = null;
// isQuitting (2026-11-01) — flips true in 'before-quit', which fires before
// any window gets its own 'close' event for EVERY real quit path (the
// tray's Quit item, electron-updater's quitAndInstall, OS shutdown/logoff),
// so mainWindow's 'close' handler below can tell "the app is actually
// exiting" apart from "the user just clicked the titlebar's close button."
let isQuitting = false;
let wsHandle: WsClientHandle | null = null;
let twitchIrcHandle: TwitchIrcHandle | null = null;
let remoteConfig: JumpscareConfigResponse | null = null;
let scenesConfig: ScenesConfigResponse | null = null;
let currentStatus: DesktopStatus = { connected: false, me: null };
let mediaServerInfo: MediaServerInfo | null = null;

function createMainWindow(): void {
  if (mainWindow) {
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.show();
    mainWindow.focus();
    return;
  }
  mainWindow = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1040,
    minHeight: 680,
    title: 'KickPulse Desktop',
    icon: path.join(__dirname, '../assets/icon.png'),
    // Frameless (2026-10-20, direct feedback: "that logo on the top bar of
    // the app is far too small to even be seen. lets just center the name
    // kickpulse on that bar") — a native OS title bar can't center its text
    // or show the icon any bigger than the OS's own fixed small size, so
    // there's no frame-only fix for either complaint. The app now draws its
    // own title bar (components/TitleBar.tsx) with the name centered and
    // its own min/max/close buttons; the real logo moved to the sidebar
    // instead (see Sidebar.tsx), where it can actually be seen.
    frame: false,
    autoHideMenuBar: true,
    backgroundColor: '#0b0b10',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      // Alert Studio / Overlay Studio (2026-10-16) — both editor pages now
      // embed the real website's own editor in a <webview>, rather than a
      // second, independently-drifting native re-implementation (see
      // OverlayStudioPage.tsx/AlertStudioPage.tsx's own headers). Needs the
      // tag explicitly enabled; contextIsolation/nodeIntegration above are
      // unaffected — a <webview>'s guest page gets its own separate process
      // and web-standard sandboxing regardless of this flag.
      webviewTag: true,
    },
  });

  if (isDev) {
    mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL!);
  } else {
    mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  // Background mode (2026-11-01, direct request) — hide instead of close,
  // so the overlay/OBS/Meld connections/lights/voice all keep running the
  // same way they already do while the window is simply unfocused. Only
  // lets the real close through when the app is genuinely quitting
  // (isQuitting, set in 'before-quit' below) or the user has turned this
  // off in Settings (minimizeToTrayOnClose: false).
  mainWindow.on('close', (e) => {
    if (isQuitting) return;
    if (loadConfig().minimizeToTrayOnClose === false) {
      // The overlay is a window too, so closing this one alone would leave
      // the app running invisibly ('window-all-closed' never comes). Quit
      // closes this window itself, so don't also close it from in here.
      e.preventDefault();
      setImmediate(() => app.quit());
      return;
    }
    e.preventDefault();
    mainWindow?.hide();
    if (!loadConfig().trayHintShown) {
      showTrayHint();
      saveConfig({ trayHintShown: true });
    }
  });
  mainWindow.webContents.on('console-message', ({ message }) => {
    console.log('[app console]', message);
  });
  mainWindow.on('maximize', () => mainWindow?.webContents.send('window:maximized-change', true));
  mainWindow.on('unmaximize', () => mainWindow?.webContents.send('window:maximized-change', false));
}

// Set once everything below is wired up — see its own comment there.
let reportEverything: () => void = () => {};

/** Re-fetches the jumpscare and scene settings. Keeps the current copy if the
 *  website can't be reached. */
async function refreshRemoteConfig(): Promise<void> {
  const apiKey = loadConfig().apiKey;
  if (!apiKey || !currentStatus.connected) return;
  const [jumpscare, scenes] = await Promise.all([
    getJumpscareConfig(apiKey).catch(() => null),
    getScenesConfig(apiKey).catch(() => null),
  ]);
  if (loadConfig().apiKey !== apiKey) return; // signed out or switched meanwhile
  if (jumpscare) remoteConfig = jumpscare;
  if (scenes) scenesConfig = scenes;
}

function setStatus(next: DesktopStatus): void {
  const justConnected = next.connected && next.me?.userId !== currentStatus.me?.userId;
  currentStatus = next;
  if (justConnected) reportEverything();
  mainWindow?.webContents.send('status-update', currentStatus);
}

function addChatMessage(msg: ChatFeedMessage): void {
  pushChatMessage(msg);
  mainWindow?.webContents.send('chat-feed:message', msg);
  showOverlayChat(msg);
}

function clearChat(): void {
  clearChatFeed();
  removeOverlayChat(null);
}

async function connectAccount(apiKey: string): Promise<void> {
  wsHandle?.close();
  wsHandle = null;
  twitchIrcHandle?.close();
  twitchIrcHandle = null;
  clearChat(); // a new/different account's chat history has no business lingering
  try {
    const me = await getMe(apiKey);
    setStatus({ connected: true, me });
    remoteConfig = await getJumpscareConfig(apiKey).catch(() => null);
    scenesConfig = await getScenesConfig(apiKey).catch(() => null);
    if (me.kickBroadcasterId) {
      wsHandle = connectToKickPulse(me.kickBroadcasterId, me.username, handleWsMessage);
    } else {
      console.warn('[desktop] no Kick account linked — live events cannot reach this app yet');
    }
    // Live Chat feed's Twitch half (2026-10-19) — Kick chat already arrives
    // over wsHandle above (server.js relays Kick's own Centrifugo chat
    // transport to every subscribed WS client — see handleWsMessage's own
    // centrifugo.chat.message handling); Twitch chat never does (see
    // twitch-irc.ts's own header), so this app needs its own direct
    // connection, same as the website's own chat widgets.
    if (me.twitchConnected && me.twitchUsername) {
      twitchIrcHandle = connectTwitchIrc(me.twitchUsername, (msg) => {
        const chatMsg = {
          id: msg.id, platform: 'twitch' as const, username: msg.username, content: msg.content,
          color: msg.color, badges: msg.badges, createdAt: msg.createdAt, emotesTag: msg.emotesTag,
        };
        addChatMessage(chatMsg);
      });
    }
  } catch (err: any) {
    setStatus({ connected: false, me: null, error: err?.message || 'Failed to connect' });
  }
}

/** A real jumpscare set to play a Scene, with nobody named as its cause. */
const jumpscareScene = createJumpscareSceneGuard((sceneId) => {
  const scene = scenesConfig?.scenes.find((s) => s.id === sceneId);
  if (scene) playScene({ scene, tokens: {} });
  else console.warn('[jumpscare] its scene no longer exists', sceneId);
});

/** Every real-time message this app reacts to, regardless of which Pulse
 *  Engine action (or other trigger) produced it. See ws-client.ts's own
 *  header for why the dispatch logic lives here, not there. */
function handleWsMessage(msg: any): void {
  if (!msg || typeof msg !== 'object') return;

  if (msg.type === 'jumpscare_trigger') {
    if (remoteConfig?.mode === 'scenes' && remoteConfig.targetSceneId) jumpscareScene.jumpscare(remoteConfig.targetSceneId);
    else fireJumpscare().catch((err) => console.error('[jumpscare] fire failed', err));
    return;
  }

  if (msg.type === 'kickEvent') {
    // centrifugo.chat.message (2026-11-12, swapped from the official
    // webhook's chat.message.sent) — the Live Chat feed's Kick half.
    // Twitch chat never reaches this WS connection at all (see
    // connectAccount's own comment on why it needs its own IRC
    // connection). lib/kickCentrifugo.js's own relay already normalizes
    // the payload and merges classic badges + any selected badges_v2 image
    // into one `badges` array (kickBadges.ts's own BadgeData shape), so
    // this app needs no badge-shape handling of its own beyond passing
    // them straight through.
    if (msg.event === 'centrifugo.chat.message' && msg.payload) {
      const chatMsg = {
        id: String(msg.payload.id || `kick-${Date.now()}-${Math.random()}`),
        platform: 'kick' as const,
        username: msg.payload.username || 'Unknown',
        content: msg.payload.content || '',
        color: msg.payload.color || null,
        badges: msg.payload.badges || [],
        createdAt: msg.payload.createdAt || new Date().toISOString(),
      };
      addChatMessage(chatMsg);
      return;
    }
    // centrifugo.chat.message_deleted (2026-11-12) — the one thing the
    // official webhook pipeline never had an equivalent for at all: a
    // message deleted anywhere else (auto-mod, another mod, Kick itself)
    // now disappears from this app's Live Chat feed too, same as it
    // already does on the website's Chat Dock/Chat Overlay widget.
    if (msg.event === 'centrifugo.chat.message_deleted' && msg.payload?.id) {
      const id = String(msg.payload.id);
      removeChatMessage(id);
      removeOverlayChat(id);
      mainWindow?.webContents.send('chat-feed:message-deleted', id);
      return;
    }
    // youtube.chatMessage / tiktok.chatMessage (2026-10-20, direct request:
    // "add tiktok and youtube chat and events (whatever we are actually
    // able to track as it hasnt been tested much)") — both arrive over
    // this exact same WS connection, same generic envelope Kick's own
    // events use (lib/youtubeLive.js's broadcastYoutubeAlert/
    // lib/tiktokLive.js's broadcastTiktokChat aren't Kick-specific, just
    // this app's one shared relay). Both are genuinely gated server-side on
    // a real OBS Chat Overlay/Scrolling Chat widget having YouTube/TikTok
    // chat configured AND actively connected somewhere — this app doesn't
    // trigger that capture on its own, it only ever receives these if
    // something else already has it running. Untested against real
    // traffic as of this writing (no confirmed-live YouTube/TikTok account
    // to verify against) — payload shapes are taken directly from those
    // two lib files' own broadcast call sites, not guessed.
    if (msg.event === 'youtube.chatMessage' && msg.payload) {
      const chatMsg = {
        id: `yt-${Date.now()}-${Math.random()}`,
        platform: 'youtube' as const,
        username: msg.payload.username || 'Unknown',
        content: msg.payload.content || '',
        color: null,
        badges: msg.payload.badges || [],
        createdAt: new Date().toISOString(),
      };
      addChatMessage(chatMsg);
      return;
    }
    if (msg.event === 'tiktok.chatMessage' && msg.payload) {
      const chatMsg = {
        id: `tt-${Date.now()}-${Math.random()}`,
        platform: 'tiktok' as const,
        username: msg.payload.username || 'Unknown',
        content: msg.payload.content || '',
        color: null,
        badges: msg.payload.badges || [],
        createdAt: new Date().toISOString(),
      };
      addChatMessage(chatMsg);
      return;
    }
    if (handleBroadcastEvent(msg.event, msg.payload) || handleLightEvent(msg.event, msg.payload)) return;
    // voice.setEnabled (2026-10-27) — the Stream Deck plugin's own new
    // "Toggle Voice Commands" button, routed through the same WS hub as
    // every other remote-control action. mode 'toggle' flips whatever
    // Voice Commands is currently set to; 'on'/'off' set it directly.
    if (msg.event === 'voice.setEnabled' && msg.payload?.mode) {
      const mode = msg.payload.mode;
      const next = mode === 'toggle' ? !isVoiceListening() : mode === 'on';
      setVoiceEnabled(next);
      return;
    }
    // scenes.play — Pulse Scenes (the text/media/light/shape/fill/counter/
    // container composer), fired by a Pulse Engine trigger_scene action
    // (among other real triggers — see ScenesWidget.tsx on the website,
    // this mirrors its own handleWsEvent exactly: no kind-matching, every
    // fire already names its exact target scene by id). The website's own
    // widget does this same lookup against its own freshly-fetched config;
    // this app keeps a copy (refreshed every few minutes), and fetches again
    // if asked for a scene it hasn't seen yet — one just made on the website.
    if (msg.event === 'scenes.play' && msg.payload?.sceneId) {
      const { sceneId, username, amount, message, viewers, reward } = msg.payload;
      jumpscareScene.sceneAskedFor(sceneId);
      const play = () => {
        const scene = scenesConfig?.scenes.find((s) => s.id === sceneId);
        if (scene) playScene({ scene, tokens: { username, amount, message, viewers, reward } });
        return !!scene;
      };
      if (!play()) {
        refreshRemoteConfig()
          .then(() => { if (!play()) console.warn('[scenes] scenes.play fired for an id this app has no config for', sceneId); })
          .catch(() => {});
      }
      return;
    }

    // clip.create — a !clip chat command (server.js, Kick-only, desktop-only
    // gated) asking this app to actually create a real Kick clip. See
    // kick-clip.ts's own header for the full mechanism — trim_start is now
    // measured live from Kick's own preview playlist in there, not sent by
    // the server at all. Fire-and-forget from this handler's own
    // perspective — createKickClip() does the real work async and
    // postClipResult() reports back whenever it resolves, however long
    // that takes.
    if (msg.event === 'clip.create' && msg.payload?.requestId) {
      const { requestId, kickSlug, videoId, duration, title, debug } = msg.payload;
      const apiKey = loadConfig().apiKey;
      createKickClip({ kickSlug, videoId, duration: Number(duration) || 30, title: title || 'Clip', debug: !!debug })
        .then((result) => { if (apiKey) return postClipResult(apiKey, requestId, result); })
        .catch((e) => {
          console.error('[clip] createKickClip threw', e);
          if (apiKey) postClipResult(apiKey, requestId, { ok: false, error: e?.message || String(e) });
        });
      return;
    }

    // A REAL Kick webhook event (follow/sub/gift/kicks/reward/ban/live-
    // status) — explicit allowlist, not "anything we didn't already handle
    // above" (see chat-feed.ts's own comment on KNOWN_KICK_EVENT_TYPES for
    // the 2026-10-19 nowPlaying.update spam this fixes: the server
    // broadcasts a lot of other per-widget control signals the exact same
    // way, e.g. spinWheel.*/nameRoller.*/timer.*/credits.roll/nowPlaying.*,
    // none of which are "events" worth showing here).
    if (msg.event && msg.payload && KNOWN_KICK_EVENT_TYPES.has(msg.event)) {
      // youtube.* events share this same envelope (see the chatMessage
      // branches above) but aren't Kick — tag them correctly rather than
      // defaulting every event here to 'kick'.
      const evtPlatform: 'youtube' | 'kick' = msg.event.startsWith('youtube.') ? 'youtube' : 'kick';
      const evt = {
        id: `kick-${msg.event}-${Date.now()}-${Math.random()}`,
        platform: evtPlatform,
        eventType: msg.event,
        summary: summarizeKickEvent(msg.event, msg.payload),
        createdAt: new Date().toISOString(),
      };
      pushEvent(evt);
      mainWindow?.webContents.send('chat-feed:event', evt);
    }
    return;
  }

  // twitchEvent (2026-10-19) — every NON-chat Twitch event (chat is its own
  // IRC connection, see connectAccount) server.js already fans out over
  // this same WS connection but this app never did anything with before.
  // Same explicit allowlist as the Kick side above.
  if (msg.type === 'twitchEvent' && msg.event && msg.payload && KNOWN_TWITCH_EVENT_TYPES.has(msg.event)) {
    const evt = {
      id: `twitch-${msg.event}-${Date.now()}-${Math.random()}`,
      platform: 'twitch' as const,
      eventType: msg.event,
      summary: summarizeTwitchEvent(msg.event, msg.payload),
      createdAt: new Date().toISOString(),
    };
    pushEvent(evt);
    mainWindow?.webContents.send('chat-feed:event', evt);
  }
}

/** Builds the jumpscare payload to actually play: whatever the website has
 *  configured on the Jumpscare Meter widget's 'overlay' mode, else a plain
 *  on-brand placeholder (so the test hotkey/button always does SOMETHING
 *  even before anyone's configured a real one) — never a bundled "sample"
 *  media file. There used to be one (assets/sample-jumpscare.mp4, deleted
 *  2026-10-19): it was, in fact, a recorded Alert Studio Gift-alert test
 *  fire (spinning sacred-geometry background, "BigGifter GIFTED 100" text,
 *  a checkerboard transparency artifact baked right into the pixels from
 *  however it got exported) — completely unrelated to jumpscares, and
 *  completely unrelated to whatever's actually in anyone's account. It only
 *  ever played because this function fell back to it whenever
 *  remoteConfig.mediaUrl was empty, which is EXACTLY what a real account
 *  configured for 'scenes' mode (targetSceneId instead of uploaded media)
 *  looks like — see fireJumpscare()'s own scenes-mode branch below, which is
 *  the actual fix: a 'scenes'-mode account now gets its real configured
 *  Scene, never falls into this function at all. */
async function resolvePayload(): Promise<JumpscarePayload> {
  if (remoteConfig?.mediaUrl) {
    return {
      mediaUrl: remoteConfig.mediaUrl,
      audioUrl: remoteConfig.audioUrl || undefined,
      duration: remoteConfig.duration,
      volume: remoteConfig.volume,
    };
  }

  return { mediaUrl: '', duration: 3, volume: 0, placeholder: true };
}

function toFileUrl(p: string): string {
  // Windows paths need their backslashes flipped for a valid file:// URL.
  const normalized = p.replace(/\\/g, '/');
  return `file:///${normalized}`;
}

async function fireJumpscare(): Promise<void> {
  // 'scenes' mode (2026-10-19 fix — see resolvePayload()'s own comment) —
  // the real configured reaction is a Pulse Scene, not jumpscare media at
  // all. Play the REAL targeted scene the exact same way a live
  // `scenes.play` WS event does, instead of ever falling through to a media
  // player with nothing real to show. A missing/deleted target scene falls
  // through to the placeholder below rather than silently doing nothing.
  if (remoteConfig?.mode === 'scenes' && remoteConfig.targetSceneId) {
    const scene = scenesConfig?.scenes.find((s) => s.id === remoteConfig!.targetSceneId);
    if (scene) {
      playScene({
        scene,
        tokens: { username: 'TestUser', amount: 25, message: 'Test Jumpscare', viewers: 42, reward: 'Test Reward' },
      });
      return;
    }
  }
  playJumpscare(await resolvePayload());
}

/** Shared by the "Test a Scene Now" button and the test hotkey below — see
 *  the `scenes:test` IPC handler for why this falls back to SAMPLE_SCENE. */
function testSceneNow(): void {
  const scene = scenesConfig?.scenes?.[0] ?? SAMPLE_SCENE;
  playScene({
    scene: scene as any,
    tokens: { username: 'TestUser', amount: 25, message: 'Hello from the desktop app!', viewers: 42, reward: 'Test Reward' },
  });
}

function applyOverlayOptions(): void {
  const { overlayEnabled, overlaySound, overlayChat } = loadConfig();
  setOverlayOptions({ enabled: overlayEnabled !== false, sound: overlaySound !== false, chat: cleanChatOverlay(overlayChat) });
}

/** Opt-in (Overlay page) — see testHotkeysEnabled in types.ts for why. */
function applyTestHotkeys(): void {
  globalShortcut.unregister(TEST_JUMPSCARE_HOTKEY);
  globalShortcut.unregister(TEST_SCENE_HOTKEY);
  if (!loadConfig().testHotkeysEnabled) return;
  globalShortcut.register(TEST_JUMPSCARE_HOTKEY, () => {
    fireJumpscare().catch((err) => console.error('[jumpscare] test hotkey failed', err));
  });
  globalShortcut.register(TEST_SCENE_HOTKEY, testSceneNow);
}

app.whenReady().then(async () => {
  applyOverlayOptions();
  createOverlayWindow(loadConfig().overlayDisplayId);
  createMainWindow();
  createTray(createMainWindow, () => app.quit());

  // Self-heal if the CONFIGURED display gets unplugged mid-session — see
  // watchDisplayChanges's own comment. No need to notify the renderer here;
  // the Overlay settings page re-fetches current status itself whenever
  // it's open (same "don't bother pushing a live update for a rare edge
  // case" tradeoff this app already makes elsewhere, e.g. light devices).
  watchDisplayChanges(() => loadConfig().overlayDisplayId, () => {});

  applyTestHotkeys();

  try {
    mediaServerInfo = await startMediaServer(() => loadConfig().localMediaLibrary);
    console.log('[media server] listening at', mediaServerInfo.baseUrl);
  } catch (err: any) {
    console.error('[media server] failed to start', err?.message || err);
  }


  const sendToMainWindow = (channel: string, data: unknown) => mainWindow?.webContents.send(channel, data);
  registerBroadcastIpc(sendToMainWindow);
  registerLightsIpc(sendToMainWindow);
  registerVoiceSettingsIpc();
  registerWebsiteIpc();

  // Auto-update (2026-10-26) — see electron/updater.ts for the full
  // reasoning. Started here (not earlier in whenReady) so it fires after
  // mainWindow exists, since status pushes need somewhere to send to.
  initUpdater(() => mainWindow);
  ipcMain.handle('updater:get-status', () => getUpdaterStatus());
  ipcMain.handle('updater:check', () => checkForUpdates());
  ipcMain.handle('updater:install', () => installUpdate());

  // ----- Account / config -----
  ipcMain.handle('config:get', () => loadConfig());
  ipcMain.handle('status:get', () => currentStatus);
  ipcMain.handle('editor-session:get', () => {
    const { apiKey } = loadConfig();
    return apiKey ? getSessionTokens(apiKey) : null;
  });
  ipcMain.handle('config:set-minimize-to-tray', (_e, enabled: boolean) => {
    saveConfig({ minimizeToTrayOnClose: enabled });
    return { ok: true };
  });
  ipcMain.handle('config:set-test-hotkeys', (_e, enabled: boolean) => {
    saveConfig({ testHotkeysEnabled: enabled });
    applyTestHotkeys();
    return { ok: true };
  });

  // Shared by config:save-api-key AND the two OAuth login handlers below —
  // a real session_token from logging in goes through the IDENTICAL
  // connect path a pasted API key does (same Bearer slot server-side, see
  // oauth-login.ts's own header), so there's no reason for a second copy
  // of this logic.
  async function saveApiKeyAndConnect(apiKey: string): Promise<{ ok: true } | { ok: false; error: string }> {
    try {
      const me = await getMe(apiKey);
      saveConfig({ apiKey });
      remoteConfig = await getJumpscareConfig(apiKey).catch(() => null);
      scenesConfig = await getScenesConfig(apiKey).catch(() => null);
      setStatus({ connected: true, me });
      wsHandle?.close();
      wsHandle = me.kickBroadcasterId ? connectToKickPulse(me.kickBroadcasterId, me.username, handleWsMessage) : null;
      twitchIrcHandle?.close();
      twitchIrcHandle = null;
      clearChat();
      if (me.twitchConnected && me.twitchUsername) {
        twitchIrcHandle = connectTwitchIrc(me.twitchUsername, (msg) => {
          const chatMsg = {
            id: msg.id, platform: 'twitch' as const, username: msg.username, content: msg.content,
            color: msg.color, badges: msg.badges, createdAt: msg.createdAt, emotesTag: msg.emotesTag,
          };
          addChatMessage(chatMsg);
        });
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Invalid API key' };
    }
  }

  ipcMain.handle('config:save-api-key', (_e, apiKey: string) => saveApiKeyAndConnect(apiKey));

  // "Login with Kick/Twitch" (2026-10-20) — see electron/oauth-login.ts's
  // own header for the full flow. Each one opens a real login window,
  // and on success hands the resulting session_token to the exact same
  // connect path an API key already uses.
  ipcMain.handle('auth:login-kick', async () => {
    try {
      const sessionToken = await loginWithKick();
      return await saveApiKeyAndConnect(sessionToken);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Kick login failed' };
    }
  });
  ipcMain.handle('auth:login-twitch', async () => {
    try {
      const sessionToken = await loginWithTwitch();
      return await saveApiKeyAndConnect(sessionToken);
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Twitch login failed' };
    }
  });

  // Custom title bar window controls (2026-10-20) — the main window is now
  // frame: false, so minimize/maximize/close no longer exist natively;
  // TitleBar.tsx's buttons call these over IPC instead.
  ipcMain.handle('window:minimize', () => mainWindow?.minimize());
  ipcMain.handle('window:maximize-toggle', () => {
    if (!mainWindow) return;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
  });
  ipcMain.handle('window:close', () => mainWindow?.close());
  ipcMain.handle('window:is-maximized', () => !!mainWindow?.isMaximized());

  // Lets the UI show which build is actually installed (2026-10-27, direct
  // request after a release-pipeline bug briefly left auto-update unable to
  // tell two versions apart) — reads package.json's version via Electron's
  // own app.getVersion(), the same value electron-builder stamps into the
  // installer, so this can never drift from what was actually shipped.
  ipcMain.handle('app:get-version', () => app.getVersion());

  ipcMain.handle('config:disconnect', () => {
    wsHandle?.close();
    wsHandle = null;
    twitchIrcHandle?.close();
    twitchIrcHandle = null;
    clearChat();
    remoteConfig = null;
    scenesConfig = null;
    saveConfig({ apiKey: null });
    setStatus({ connected: false, me: null });
  });

  ipcMain.handle('test-jumpscare', () => fireJumpscare());

  // Plays the first configured Pulse Scene with placeholder tokens — the
  // Scenes equivalent of the jumpscare test hotkey, so a streamer can see
  // what a scene actually looks like on the real overlay without needing a
  // live Pulse Engine trigger to fire one for real. Falls back to the
  // bundled SAMPLE_SCENE (no account/config needed at all) — the button
  // always does SOMETHING.
  ipcMain.handle('scenes:test', () => {
    if (loadConfig().overlayEnabled === false) return { ok: false, error: 'The overlay is turned off' };
    testSceneNow();
    return { ok: true };
  });

  // ----- Overlay display (2026-10-18) -----
  ipcMain.handle('overlay:list-displays', () => listDisplays());
  ipcMain.handle('overlay:get-current', () => ({
    configuredId: loadConfig().overlayDisplayId,
    current: getCurrentDisplay(),
  }));
  ipcMain.handle('overlay:set-display', (_e, id: number | null) => {
    saveConfig({ overlayDisplayId: id });
    return moveOverlayToDisplay(id);
  });
  ipcMain.handle('overlay:set-options', (_e, options: { enabled?: boolean; sound?: boolean; chat?: Partial<ChatOverlayOptions> }) => {
    saveConfig({
      ...(typeof options?.enabled === 'boolean' ? { overlayEnabled: options.enabled } : {}),
      ...(typeof options?.sound === 'boolean' ? { overlaySound: options.sound } : {}),
      ...(options?.chat ? { overlayChat: cleanChatOverlay({ ...loadConfig().overlayChat, ...options.chat }) } : {}),
    });
    applyOverlayOptions();
    return { ok: true };
  });
  // Only on the overlay, not in the Dashboard's chat.
  ipcMain.handle('overlay:test-chat', () => {
    const lines: [string, string, string][] = [
      ['NightOwl', '#53fc18', 'this is what chat looks like over your game'],
      ['PixelPirate', '#38bdf8', 'behind you!!'],
      ['CouchCoach', '#f59e0b', 'longer messages wrap onto a second line so you can still read all of it without looking away'],
    ];
    lines.forEach(([username, color, content], i) => setTimeout(() => showOverlayChat({
      id: `test-${Date.now()}-${i}`, platform: 'kick', username, content, color, badges: [], createdAt: new Date().toISOString(),
    }), i * 900));
    return { ok: true };
  });
  ipcMain.handle('overlay:test-highlight', () => {
    flashHighlight();
    return { ok: true };
  });

  // ----- General-purpose local media library -----
  ipcMain.handle('media:add', async () => {
    const res = await dialog.showOpenDialog(mainWindow ?? (undefined as any), {
      properties: ['openFile'],
      filters: [
        { name: 'Media', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    return addLocalMediaItem(res.filePaths[0]);
  });

  ipcMain.handle('media:list', () => loadConfig().localMediaLibrary);
  ipcMain.handle('media:remove', (_e, id: string) => removeLocalMediaItem(id));
  ipcMain.handle('media:get-server-info', () => mediaServerInfo ?? { port: 0, baseUrl: '' });

  // Live Chat & Event Feed (2026-10-19) — get-recent answers the page's own
  // mount-time fetch (so opening the page late still shows recent history,
  // not just whatever arrives from that point on); live updates arrive via
  // the 'chat-feed:message'/'chat-feed:event' events pushed from
  // handleWsMessage/connectAccount above. get-viewer-info is the Community
  // Bans threat-level + Viewer Flags lookup, batched per currently-visible
  // chatter (see kickpulse-new's routes/desktop.js's own /viewer-info).
  ipcMain.handle('chat-feed:get-recent', () => ({ chat: getRecentChat(), events: getRecentEvents() }));
  ipcMain.handle('chat-feed:get-viewer-info', (_e, usernames: string[], platform: 'kick' | 'twitch') =>
    getViewerInfo(requireApiKey(), usernames, platform));
  ipcMain.handle('chat-feed:get-threat-settings', () => getCommunityBanSettings(requireApiKey()));

  // Reply box (2026-11-11, direct request: "users would like to be able to
  // actually reply to their chats") — sends AS THE STREAMER'S OWN connected
  // account (not a bot), reusing /send-chat's existing "user mode" and its
  // new Twitch counterpart /send-chat-twitch — see electron/api.ts's own
  // comment for why no new OAuth login was needed for either. replyToId is
  // the real message id a chat row carries (kickpulse-new's chat.message.
  // sent payload / Twitch IRC's own tag), threaded through as a native
  // reply on whichever platform supports it. Twitch ids carry this app's
  // own 'tw-' prefix (see chat-feed.ts/main.ts's handleWsMessage) that has
  // to come back off before it's a real Twitch message id again.
  ipcMain.handle('chat-feed:send', async (_e, body: { platform: 'kick' | 'twitch'; content: string; replyToId?: string | null }) => {
    const apiKey = requireApiKey();
    try {
      if (body.platform === 'kick') {
        const broadcasterUserId = currentStatus.me?.kickBroadcasterId;
        if (!broadcasterUserId) return { ok: false, error: 'No Kick account linked' };
        await sendKickChatAsUser(apiKey, { content: body.content, broadcasterUserId, replyToMessageId: body.replyToId || null });
      } else {
        const replyParentMessageId = body.replyToId ? body.replyToId.replace(/^tw-/, '') : null;
        await sendTwitchChatAsUser(apiKey, { content: body.content, replyParentMessageId });
      }
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to send message' };
    }
  });

  // Emote picker (bonus ask: "we fetch the emotes really well with the chat
  // bot, global, emojis and the users own emotes are all available") — Kick
  // needs no auth at all (kick-emotes.ts hits kick.com's own public
  // endpoint directly), keyed off the connected streamer's own username;
  // Twitch goes through the website's /twitch-emotes route.
  ipcMain.handle('chat-feed:get-kick-emotes', () => {
    const slug = currentStatus.me?.username;
    return slug ? getKickEmotes(slug) : Promise.resolve({ channelEmotes: [], globalEmotes: [], emojis: [] });
  });
  ipcMain.handle('chat-feed:get-twitch-emotes', () => getTwitchEmotes(requireApiKey()));

  // ----- Connections (2026-10-22, native rebuild — direct feedback: "I want
  // the settings and connections page on the desktop app to be actually on
  // the app. Not loading the site.") -----
  // Linking a platform/connecting a custom bot changes what getMe() returns
  // (kickConnected/twitchConnected, Kick WS hookup, Twitch IRC join) — reuse
  // saveApiKeyAndConnect's own refresh/reconnect logic afterward rather than
  // just patching currentStatus by hand, so a first-time Kick link (e.g. a
  // Twitch-only connection adding Kick) actually starts that connection
  // immediately instead of needing an app restart.
  ipcMain.handle('connections:link-kick', async () => {
    try {
      const me = currentStatus.me;
      if (!me) throw new Error('Not connected yet');
      await linkKick(requireApiKey());
      await saveApiKeyAndConnect(requireApiKey());
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to connect Kick' };
    }
  });
  ipcMain.handle('connections:link-twitch', async () => {
    try {
      const me = currentStatus.me;
      if (!me) throw new Error('Not connected yet');
      await linkTwitch(requireApiKey());
      await saveApiKeyAndConnect(requireApiKey());
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to connect Twitch' };
    }
  });
  ipcMain.handle('connections:disconnect-twitch', async () => {
    await disconnectTwitchPlatform(requireApiKey());
    await saveApiKeyAndConnect(requireApiKey());
    return { ok: true };
  });

  ipcMain.handle('connections:youtube-status', () => getYoutubeStatus(requireApiKey()));
  ipcMain.handle('connections:youtube-connect', (_e, handle: string) => connectYoutube(requireApiKey(), handle));
  ipcMain.handle('connections:youtube-connect-secondary', (_e, handle: string) => connectYoutubeSecondary(requireApiKey(), handle));
  ipcMain.handle('connections:youtube-disconnect', () => disconnectYoutube(requireApiKey()));
  ipcMain.handle('connections:youtube-disconnect-secondary', () => disconnectYoutubeSecondary(requireApiKey()));

  ipcMain.handle('connections:tiktok-status', () => getTiktokStatus(requireApiKey()));
  ipcMain.handle('connections:tiktok-connect', (_e, username: string) => connectTiktok(requireApiKey(), username));
  ipcMain.handle('connections:tiktok-disconnect', () => disconnectTiktok(requireApiKey()));

  // Kick web session for Clips (2026-10-29) — no API key involved at all,
  // purely local Electron session state. See kickWebLogin.ts's own header.
  ipcMain.handle('connections:kick-web-session-status', () => getKickWebSessionStatus());
  ipcMain.handle('connections:kick-web-login', () => openKickWebLogin());

  ipcMain.handle('connections:bot-status', () => getBotIdentityStatus(requireApiKey()));
  ipcMain.handle('connections:bot-connect', async (_e, platform: 'kick' | 'twitch') => {
    try {
      const apiKey = requireApiKey();
      if (platform === 'kick') await connectCustomBotKick(apiKey);
      else await connectCustomBotTwitch(apiKey);
      return { ok: true };
    } catch (err: any) {
      return { ok: false, error: err?.message || 'Failed to connect bot account' };
    }
  });
  ipcMain.handle('connections:bot-disconnect', (_e, platform: 'kick' | 'twitch') => disconnectBotIdentity(requireApiKey(), platform));

  ipcMain.handle('connections:subscription-status', () => {
    const me = currentStatus.me;
    if (!me) return { kick: false, twitch: false };
    return getSubscriptionStatus(me.userId);
  });
  ipcMain.handle('connections:subscribe-events', (_e, platform: 'kick' | 'twitch') => {
    const me = currentStatus.me;
    if (!me) throw new Error('Not connected yet');
    return subscribeEvents(me.userId, platform);
  });

  // ----- Settings (2026-10-22, native rebuild) -----
  ipcMain.handle('settings:delete-account', async () => {
    const result = await deleteAccount(requireApiKey());
    if (result.ok) {
      // Same teardown as config:disconnect above — the account no longer
      // exists at all now, so there's nothing left to stay connected to.
      wsHandle?.close(); wsHandle = null;
      twitchIrcHandle?.close(); twitchIrcHandle = null;
      clearChat();
      remoteConfig = null;
      scenesConfig = null;
      saveConfig({ apiKey: null });
      setStatus({ connected: false, me: null });
    }
    return result;
  });

  // Public, no apiKey needed — but still routed through main (not a plain
  // renderer fetch) so it goes through the same configurable
  // KICKPULSE_API_BASE every other call here respects.
  ipcMain.handle('chat-feed:get-kick-subscriber-badges', (_e, slug: string) => getKickSubscriberBadges(slug));

  // Web links only — openExternal will otherwise happily launch file: paths
  // and any program registered for a custom link type.
  ipcMain.handle('open-external', async (_e, url: string) => {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url);
  });

  // Webview guest preload (2026-10-18) — see electron/webview-preload.ts's
  // own header. Compiles alongside main.ts/preload.ts to the same output
  // dir, so this is just that same dir with a different filename.
  ipcMain.handle('get-webview-preload-url', () => toFileUrl(path.join(__dirname, 'webview-preload.js')));

  // browse-local-file (2026-10-18) — the HOST half of webview-preload.ts's
  // round trip: a page embedded in a <webview> (website content, via
  // ipcRenderer.sendToHost) asks the REAL renderer process (which owns this
  // app's native file dialog and local media server) to pick a file, and
  // the result is sent back into that same guest page. Each embed page's
  // own <webview> wires this up — see src/lib/webviewBridge.ts.
  ipcMain.handle('browse-local-file-for-webview', async () => {
    const res = await dialog.showOpenDialog(mainWindow ?? (undefined as any), {
      properties: ['openFile'],
      filters: [
        { name: 'Media', extensions: ['png', 'jpg', 'jpeg', 'gif', 'webp', 'mp4', 'webm', 'mov', 'mp3', 'wav', 'ogg'] },
      ],
    });
    if (res.canceled || !res.filePaths[0]) return null;
    const item = addLocalMediaItem(res.filePaths[0]);
    if (!mediaServerInfo) return null;
    return `${mediaServerInfo.baseUrl}/media/${item.id}`;
  });

  const existing = loadConfig();
  if (existing.apiKey) connectAccount(existing.apiKey);
  autoConnectBroadcast();
  // So Pulse Engine's pickers are filled right after launch.
  reportLights();
  // Re-report periodically too, not just on boot/mutation — the website's
  // own cache of this (lib/lightDevices.js etc.) deliberately goes stale
  // after 10 minutes with no report (quitting the app should make its
  // pickers go empty, not keep showing devices/scenes/reactions that may no
  // longer be real), but that same timeout was making a long-running,
  // completely idle app look just as stale — found 2026-10-21 checking why
  // the website "doesn't recognize" scenes/reactions that had genuinely been
  // reported hours earlier. Comfortably under the 10-minute expiry so an
  // open app never goes quiet long enough to trip it.
  reportEverything = () => {
    reportLights();
    reportVoiceEnabledNow();
    reportBroadcast();
  };
  setInterval(reportEverything, 4 * 60 * 1000);
  // A scene or jumpscare edited on the website mid-stream reaches this app
  // without a restart. (An unknown scene is also fetched on demand, see
  // scenes.play.)
  setInterval(refreshRemoteConfig, 5 * 60 * 1000);
  // Apply whichever Light Scene is the current baseline the moment the app
  // opens — "They should be able to set a default for their lights that
  // gets sent out when the app opens" (direct request). A no-op if nothing's
  // been set as active yet.
  lightScenes.applyActiveScene().catch(() => {}).then(() => lights.findMovedLights()).catch(() => {});
  resumeVoice();
  removeOldCaptionModels();
});

app.on('before-quit', () => {
  isQuitting = true;
});

app.on('window-all-closed', () => {
  // A safety net only — mainWindow's own 'close' handler decides between
  // hiding to the tray and quitting.
  if (process.platform !== 'darwin') app.quit();
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  wsHandle?.close();
  twitchIrcHandle?.close();
  disconnectBroadcast();
  destroyTray();
});
