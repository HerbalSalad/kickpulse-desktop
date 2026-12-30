// electron/types.ts — shapes shared across main/preload/renderer.

export interface JumpscarePayload {
  mediaUrl: string;
  audioUrl?: string;
  duration: number; // seconds
  volume: number;   // 0..1
  // Set when there's no real media AND no real Scene configured yet (a
  // fresh install, or an account that hasn't set Jumpscare Meter up at all)
  // — see main.ts's resolvePayload(). The overlay renders a plain on-brand
  // placeholder instead of trying to play a file that doesn't represent
  // anything the streamer actually configured.
  placeholder?: boolean;
}

export interface LocalMediaItem {
  id: string;
  filePath: string;
  fileName: string;
  addedAt: number;
}

export interface DesktopConfig {
  apiKey: string | null;
  // General-purpose local media library — any file added here gets a
  // stable http://127.0.0.1:<port>/media/<id> URL any widget's own
  // "paste a URL" field (website or embedded) can reference directly.
  localMediaLibrary: LocalMediaItem[];
  obsUrl: string;
  obsPassword: string;
  // Meld Studio (2026-10-25) — "not all users use OBS." Meld's own
  // WebChannel API has no password/auth at all (confirmed from its own
  // docs — trusted-local-network-only by design), so there's no companion
  // meldPassword field the way OBS has one.
  meldUrl: string;
  // Obzidian (2026-11-08) — "not all users use OBS," same reasoning Meld
  // support already established. Obzidian speaks the real obs-websocket v5
  // protocol (see electron/obzidian-client.ts), so this is a password, not
  // a passwordless URL the way Meld's own WebChannel API is.
  obzidianUrl: string;
  obzidianPassword: string;
  // Which broadcast software to connect to by itself on launch. OBS and
  // Obzidian use the same protocol on the same default port, so at most one
  // of them may be on per address — main.ts keeps it that way.
  broadcastAutoConnect: { obs: boolean; obzidian: boolean; meld: boolean };
  // Ctrl+Alt+J / Ctrl+Alt+S test shortcuts. Opt-in: they're system-wide, and
  // on many keyboards Ctrl+Alt is AltGr — the key for typing letters like ś.
  testHotkeysEnabled: boolean;
  // Which physical display hosts the always-on overlay window (2026-10-18)
  // — null = always follow whichever display Windows currently calls
  // primary. See electron/overlay-window.ts's own DisplayOption/
  // resolveDisplay for the fallback behavior if this id stops existing.
  overlayDisplayId: number | null;
  // Background mode (2026-11-01) — closing the main window hides it instead
  // of quitting the whole app (overlay, OBS/Meld connections, lights, voice
  // all keep running); a real quit only happens from the tray's own "Quit"
  // item, or whatever triggered app.quit() directly (the updater's
  // quitAndInstall, OS shutdown). false restores the old "closing the window
  // quits everything" behavior for anyone who doesn't want a tray icon at
  // all. See electron/tray.ts and main.ts's mainWindow 'close' handler.
  minimizeToTrayOnClose: boolean;
  // trayHintShown — whether the one-time "still running in the background"
  // tray balloon has already been shown once, ever. Not reset by
  // reconnecting/disconnecting an account; this is purely "has this person
  // already learned the tray icon is there."
  trayHintShown: boolean;
  // Lights (2026-10-15) — see electron/lights/ for the real provider clients
  // (researched against Lumia Stream's own supported-brands page, per direct
  // request: "look up how lumia handles lights"). Two providers to start,
  // both deliberately chosen for needing NO cloud account at all — just a
  // device/bridge on the same local network: WLED (plain local HTTP JSON,
  // zero auth — the common ESP32/WS2812B DIY-LED-strip firmware) and
  // Philips Hue (a local bridge, one-time physical-button pairing, no login).
  // Each hueBridges entry is paired ONCE (bridgeIp + the local API username
  // Hue's own pairing flow returns); lightDevices is the flat, user-facing
  // list of individually controllable lights — a bridge's own lights are
  // added to this list one at a time after pairing, same model WLED devices
  // already use (each is its own standalone entry, not grouped under a
  // bridge in the UI).
  hueBridges: HueBridgeConfig[];
  lightDevices: LightDeviceConfig[];
  lightScenes: LightScene[];
  activeLightSceneId: string | null; // which Scene is the current baseline — applied on launch, restored after a Reaction ends
  lightReactions: LightReaction[];
  // Voice Commands (2026-10-23) — off by default, real opt-in. inputDeviceId
  // is a browser MediaDeviceInfo.deviceId (picked in the hidden voice
  // listener window's own getUserMedia enumeration) — null = the OS default
  // mic. See electron/voiceCommands.ts.
  voiceEnabled: boolean;
  voiceInputDeviceId: string | null;
  // No model-size choice any more (2026-11-06) — Voice Commands only ever
  // matches a short closed phrase list, where the Small Vosk model's own
  // strict-grammar mode already works great; Medium/Large/Extra Large just
  // cost more RAM/CPU for open-vocabulary accuracy this feature never
  // needed. See electron/voiceModels.ts.
  // voiceStrictVocabulary — "Strict phrase matching" (true, grammar-
  // constrained to your phrases + Recognition Words, much higher accuracy
  // on those, can't make out anything else) vs "Open vocabulary" (false,
  // hears anything, needed for live captions of arbitrary speech).
  voiceStrictVocabulary: boolean;
  // voiceRecognitionWords — extra words/short phrases (names, slang,
  // stream-specific terms) that help recognition accuracy without
  // themselves triggering anything, unless a voice command also happens to
  // be bound to that exact phrase. Only actually biases recognition while
  // voiceStrictVocabulary is on (Vosk's grammar is the only real biasing
  // lever this engine exposes).
  voiceRecognitionWords: string[];
  // voiceLiveCaptionsEnabled — streams recognized text up to the website
  // for the Live Captions OBS widget (routes/pulseRules.js's
  // POST /voice-caption). Off by default — nothing is sent anywhere unless
  // this is explicitly turned on, separate from Voice Commands itself being
  // on.
  voiceLiveCaptionsEnabled: boolean;
  // voiceCaptionsModel (2026-11-06) — which whisper.cpp ggml model powers
  // Live Captions specifically, independent of Voice Command matching above
  // (still Vosk — see electron/whisperCaptions.ts's header for why captions
  // moved to a separate engine entirely). See electron/whisperModels.ts.
  voiceCaptionsModel: 'base' | 'small';
}

export type LightProvider = 'wled' | 'hue' | 'govee' | 'elgato' | 'magichome';

// Light Scenes & Reactions (2026-10-18 v2 — replaces the single "Light
// Presets" concept from earlier the same day). Direct correction: a Scene
// is the STEADY-STATE baseline a streamer's lights sit at (applied once on
// app launch, and RESTORED automatically whenever a Reaction finishes) — a
// Reaction is a TEMPORARY, timed, event-triggered interruption of that
// baseline. These are genuinely different lifecycles (one persists until
// deliberately changed; one plays through and hands control back), not just
// "1 step vs several steps" as the original design treated them — splitting
// them into two real tabs/pages (and two backend modules,
// electron/light-scenes.ts / electron/light-reactions.ts) makes that
// lifecycle difference explicit instead of folding it into a `loop` flag
// with no real "return to normal after" behavior at all. Both still share
// the exact same per-device target shape below (a Scene with different
// colors per device is still what Lumia calls a "Scene"; a single shared
// color across every device is still what Lumia calls a plain "Color" —
// that part of the original research holds, it's just not conflated with
// the Reaction/Animation timing concept anymore).
export interface LightPresetStepTarget {
  on?: boolean;
  brightness?: number; // 0-100
  color?: string;       // hex, no #
  random?: boolean;     // Reactions only — ignore `color`, pick a fresh random color each time this step plays
  // transitionMs (2026-10-18) — direct feedback: "I do not see a transition
  // field" (comparing against Lumia's own Scenes tab). Real, not cosmetic —
  // see lights/wled.ts (`tt`) and lights/hue.ts (`transitiontime`); Govee's
  // real LAN protocol has no equivalent, silently ignored there (see
  // lights-manager.ts's own LightStatePatch comment).
  transitionMs?: number;
}

// A Scene — exactly ONE target-map, no steps, no loop, no duration. The
// "mood" a streamer's lights return to.
export interface LightScene {
  id: string;
  name: string;
  targets: Record<string, LightPresetStepTarget>; // key: a device id, or 'all'
}

// A Reaction — a timed sequence that plays through (once, or looping) and
// then hands control back to whichever Scene is currently active.
export interface LightReactionStep {
  durationMs: number; // how long this step holds before the next one plays, or before the lights go back to normal if it's the last
  targets: Record<string, LightPresetStepTarget>;
}
// playMode (2026-10-18 v2 — replaces the original plain `loop: boolean`).
// Direct request: "it would be nice to be able to set reactions to play for
// a set amount of time, instead of just loop until stopped, or play through
// once." 'timed' cycles the steps exactly like 'loop' does, but the
// playback engine auto-stops it (and restores the active Light Scene, same
// as any other end) once durationSeconds elapses, instead of requiring an
// explicit Stop. A legacy saved reaction only ever has
// `loop: boolean` on disk (no `playMode`) — electron/light-reactions.ts's
// listReactions() normalizes that shape on read, so this type describes
// only the current, already-normalized shape the rest of the app sees.
export type LightReactionPlayMode = 'once' | 'loop' | 'timed';
export interface LightReaction {
  id: string;
  name: string;
  playMode: LightReactionPlayMode;
  durationSeconds?: number; // only used/meaningful when playMode === 'timed'
  steps: LightReactionStep[];
  soundUrl?: string;
  soundVolume?: number; // 0-100
}

export interface HueBridgeConfig {
  bridgeIp: string;
  username: string; // the local API token Hue's own pairing flow returns
  bridgeId?: string; // permanent id, used to find it again when its address changes
}

export interface LightDeviceConfig {
  id: string;
  provider: LightProvider;
  name: string;
  // WLED, Govee, Elgato, and Magic Home/LuYa (2026-11-11) — all plain
  // IP-addressed local devices, same field for any of them.
  ip?: string;
  hardwareId?: string; // permanent id, used to find it again when its address changes
  // Hue — which bridge (by ip, matched against hueBridges) and which light
  // id on that bridge (Hue's own numeric light id, as a string).
  bridgeIp?: string;
  hueLightId?: string;
}

// Live, queried state for one configured light — never persisted, always
// fetched fresh (or pushed after a real control call) since a light's own
// on/off/brightness/color can change outside this app entirely (someone
// flips it by hand, another app controls it, WLED's own preset cycling).
export interface LightState {
  id: string;
  provider: LightProvider;
  name: string;
  reachable: boolean;
  stateUnknown?: boolean; // controllable, but its current state couldn't be read (Govee only)
  on: boolean;
  brightness: number; // 0-100
  color: string;       // hex, no #
}

export interface MeResponse {
  userId: string;
  kickBroadcasterId: string | null;
  username: string | null;
  // twitchUsername (2026-10-19) — the real Twitch username, needed to join
  // the Live Chat feed's own Twitch IRC connection (electron/twitch-irc.ts)
  // — `username` above prefers Kick's own name once both are connected, so
  // it can't be reused for this.
  twitchUsername: string | null;
  displayName: string | null;
  profilePicture: string | null;
  kickConnected: boolean;
  twitchConnected: boolean;
  // kickNeedsReauth/twitchNeedsReauth (2026-11-12) — true when that
  // platform IS connected but its stored token is flagged as stale/missing
  // a needed scope (kickpulse-new's own needs_reauth column — real,
  // dated gaps like checkTwitchChatWriteScope's user:write:chat check).
  // Always false when that platform isn't connected at all — "nothing to
  // reauth" is a distinct state from "needs reauth." Surfaced on
  // ConnectionsPage.tsx so a stale connection shows an actionable
  // "reconnect" prompt instead of chat replies just silently failing.
  kickNeedsReauth: boolean;
  twitchNeedsReauth: boolean;
  isPremium: boolean;
  isUltimate: boolean;
}

export interface JumpscareConfigResponse {
  configId: string;
  // 'scenes' mode (2026-10-19) — mirrors the website's own Jumpscare Meter
  // mode: the real configured reaction may be a Pulse Scene, not uploaded
  // media at all, in which case mediaUrl is always empty. See
  // routes/desktop.js's own comment on /jumpscare-config for the incident
  // this fixes (the app used to always fall through to a bundled
  // placeholder whenever mediaUrl was empty, regardless of mode).
  mode: 'overlay' | 'scenes';
  targetSceneId: string | null;
  mediaUrl: string;
  audioUrl: string;
  volume: number;
  duration: number;
}

export interface DesktopStatus {
  connected: boolean;
  me: MeResponse | null;
  error?: string;
}

// Auto-update (2026-10-26) — see electron/updater.ts. 'idle' covers both
// "haven't checked yet" and "checked, already on the latest version" —
// the UI has nothing useful to show a user in either case, so they're
// deliberately not split into separate states.
export type UpdaterPhase = 'idle' | 'checking' | 'downloading' | 'downloaded' | 'error';

export interface UpdaterStatus {
  phase: UpdaterPhase;
  version?: string; // the available/downloaded version, once known
  percent?: number; // 0-100, only meaningful while phase === 'downloading'
  error?: string;
}

export interface ObsSceneInfo {
  sceneName: string;
  sceneUuid: string;
}

export interface ObsSceneItemInfo {
  // number for real OBS; Obzidian's own ids are non-numeric strings like
  // "src_1" (see ObsWebSocketServer's GetSceneItemList, which documents
  // this as a deliberate spec deviation) — widened here instead of
  // Number()-coercing them away, which used to turn every Obzidian
  // sceneItemId into NaN and silently break toggling sources on/off.
  sceneItemId: number | string;
  sourceName: string;
  sceneItemEnabled: boolean;
}

export interface ObsStatus {
  connected: boolean;
  connecting: boolean;
  // Not connected, but trying again by itself in the background — e.g. the
  // app was opened before the broadcast software was.
  retrying?: boolean;
  currentScene: string | null;
  scenes: ObsSceneInfo[];
  error?: string;
  // errorCode (2026-10-16) — obs-websocket's own real numeric close code
  // when connectObs() fails, e.g. 4009 (AuthenticationFailed) — lets the
  // renderer show a specific, actionable message instead of a raw string.
  // See ObsControlPage.tsx's friendlyObsError.
  errorCode?: number;
  // Stream/record state (2026-10-15) — fetched on connect via
  // GetStreamStatus/GetRecordStatus, kept live via the StreamStateChanged/
  // RecordStateChanged events obs-websocket already sends unprompted.
  streaming: boolean;
  recording: boolean;
  streamDurationMs: number;
  recordDurationMs: number;
  // Every (scene, source) pair across every scene (2026-10-16, for the
  // obs_toggle_source Pulse Engine action's own picker — see main.ts's
  // reportObsSources and obs-client.ts's refreshAllSceneItems). Refreshed
  // on connect and whenever a scene or scene-item is added/removed.
  sources: { sceneName: string; sourceName: string }[];
  // Every (source, filter) pair across every known source (2026-10-30, for
  // the obs_toggle_filter Pulse Engine action's own picker — direct
  // request: "trigger and control filters for OBS and meld"). Refreshed
  // alongside sources — see obs-client.ts's refreshAllSceneItems.
  filters: { sourceName: string; filterName: string; filterEnabled: boolean }[];
}

// Meld Studio (2026-10-25) — see electron/meld-client.ts's own header for
// the full WebChannel API writeup and what's confirmed vs. inferred.
export interface MeldSceneInfo {
  sceneId: string;
  sceneName: string;
}

export interface MeldLayerInfo {
  sceneId: string;
  layerId: string;
  layerName: string;
  visible: boolean;
}

// Every effect item across every known layer (2026-10-30, for the
// meld_toggle_filter Pulse Engine action's own picker — direct request:
// "trigger and control filters for OBS and meld"). Confirmed against
// Meld's own WebChannelAPI.md: an 'effect' session item has
// { type, parent (a layer id), name, enabled } — see meld-client.ts's
// parseSession().
export interface MeldEffectInfo {
  sceneId: string;
  layerId: string;
  effectId: string;
  effectName: string;
  enabled: boolean;
}

export interface MeldStatus {
  connected: boolean;
  connecting: boolean;
  // Not connected, but trying again by itself in the background — e.g. the
  // app was opened before the broadcast software was.
  retrying?: boolean;
  currentSceneId: string | null;
  scenes: MeldSceneInfo[];
  layers: MeldLayerInfo[];
  effects: MeldEffectInfo[];
  streaming: boolean;
  recording: boolean;
  error?: string;
}

// Threat level + flags for a chatter (2026-10-19) — GET /desktop/viewer-info,
// combines lib/communityBans.js's threat-level count and lib/viewerFlags.js's
// recorded categories into one response for the Live Chat feed's own
// warning badge. threat.level 0 = none; see the website's
// lib/communityBans.js THREAT_TIERS for the real level->label mapping this
// mirrors.
export interface ViewerFlagInfo { category: string; reason: string | null; }
export interface ViewerThreatInfo { level: number; label: string; count: number; }
export interface ViewerInfo { threat: ViewerThreatInfo; flags: ViewerFlagInfo[]; }

export interface MediaServerInfo {
  port: number;
  baseUrl: string;
}

// Scenes (Pulse Scenes, "scenes_configs" on the website) — a full
// text/media/light/shape/fill/counter/container scene composer, fired by a
// Pulse Engine `trigger_scene` action (among other triggers). The main
// process only ever needs to look a scene up by id and hand the whole
// object to the overlay renderer — it has no opinion on what's actually
// inside one, so it stays loosely typed here; the renderer (src/) defines
// its own strict element types (ported from the website's useAlertStudio.ts/
// useScenes.ts) for the JSX that actually draws it.
export interface SceneSummary {
  id: string;
  name: string;
  [key: string]: unknown;
}

export interface ScenesConfigResponse {
  broadcasterId?: string | null;
  scenes: SceneSummary[];
}

// The resolved "play this scene now" payload sent to the overlay window —
// the full scene object (background/elements/transitions/etc, whatever
// shape the website's own PulseScene type has) plus the {username}/{amount}/
// {message}/{viewers}/{reward} tokens it should substitute, same vocabulary
// Pulse Engine's own bot_message action already uses.
export interface ScenePlayPayload {
  scene: SceneSummary;
  tokens: {
    username?: string;
    amount?: number | string;
    message?: string;
    viewers?: number | string;
    reward?: string;
  };
}
