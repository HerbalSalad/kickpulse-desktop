# KickPulse Desktop

The Windows desktop app for KickPulse streamers. It plays jumpscares and
Scenes on your screen over your game, controls your broadcast software and
smart lights, listens for voice commands, and gives you native pages for
your chat, chat bot and moderation next to the full website editors.

## What it does

- **Overlay**: one transparent, click-through, always-on-top window that
  plays Scenes and jumpscares on the monitor you pick.
- **Broadcast Software**: OBS and Obzidian (both obs-websocket v5) and Meld
  Studio (WebChannel). Switch scenes, show/hide sources, start/stop stream
  and recording, by hand or from a Pulse Engine rule.
- **Lights**: WLED, Philips Hue, Govee (LAN Control), Elgato and Magic Home.
  All local, no cloud. Light Scenes are the resting look, Light Reactions are
  temporary effects that hand back to the active scene.
- **Voice Commands** (Vosk) and live captions (whisper.cpp), both running on
  this PC.
- **Local Media**: serves a picked file at a stable
  `http://127.0.0.1:47832/media/<id>` URL any widget can use.
- **Dashboard, Chat Bot, Chat Alerts, Moderation, Community Bans, Stream
  Info**: native pages over the same server routes the website uses.
- **Overlay Studio, Alert Studio, Pulse Engine, Widgets**: the website's own
  editors, embedded, so website changes show up here without a release.

## Architecture

```
electron/              main process (CommonJS TypeScript)
  main.ts              windows, sign-in and connections, live triggers from the server
  ipc/broadcast.ts     OBS/Obzidian/Meld: page calls, Pulse Engine events, website reports
  ipc/lights.ts        the same for lights, Light Scenes and Light Reactions
  ipc/voice.ts         the Voice Commands page's calls
  ipc/website.ts       page calls that go straight to the KickPulse website
  preload.ts           the only bridge between pages and the main process;
                       every on*() returns a function that stops listening
  store.ts             settings on disk (atomic write, .bak copy, encrypted secrets)
  api.ts               KickPulse server calls
  ws-client.ts         live triggers      \ both on persistent-socket.ts, which
  twitch-irc.ts        Twitch chat        / notices dead connections and reconnects
  obsProtocolClient.ts shared by obs-client.ts and obzidian-client.ts
  meld-client.ts       Meld Studio
  lights-manager.ts    devices, live state, flash/hold
  light-addresses.ts   finds a light again when the router changes its address
  light-channel.ts     one queue per light: ordered commands, one saved "before" state
  light-scenes.ts / light-reactions.ts
  lights/              one driver per brand, plus the network scan
  voice*.ts, whisper*  voice commands and captions
  media-server.ts      local file server (Range requests supported)
  updater.ts           auto-update from GitHub Releases
src/                   renderer (React + Vite)
  App.tsx              shell: sidebar + page
  OverlayApp.tsx       what the overlay window shows
  VoiceApp.tsx         hidden window that only captures the microphone
  pages/, components/, lib/
```

The server side lives in the `kickpulse-new` repo.

### Things worth knowing before changing something

- **Server updates to commands are not partial.** `PUT /commands/:id` resets
  core fields that are missing, so always send them (see
  `src/lib/commandToggle.ts`).
- **All light changes go through `light-channel.ts`.** Writing to a driver
  directly breaks "put it back the way it was".
- **OBS and Obzidian use the same default port (4455).** Only the last one you
  connected to that address reconnects by itself.

## Running it

```
npm install
npm run dev         # Vite + Electron with reload
npm run typecheck
npm test
npm run dist        # local installer, not published
```

The installed app and a dev copy can't run at the same time.

Overlay Display has a switch for two test shortcuts, off by default:
**Ctrl+Alt+J** (jumpscare) and **Ctrl+Alt+S** (scene).

## Releasing an update

Auto-update is wired via `electron-updater` against this repo's own GitHub
Releases (`package.json`'s `build.publish`) — see `electron/updater.ts` for
the in-app side. It needs this repo's releases publicly downloadable with no
embedded credential, so the repo itself is public (flipped 2026-10-26 — not
just a public releases page on a private repo, GitHub doesn't offer that).

To ship a new version:
1. Bump `"version"` in `package.json`.
2. `GH_TOKEN=$(gh auth token) npm run release` — `electron-builder`'s publish
   step reads `GH_TOKEN` itself (separate from git's own credential helper),
   so it still needs setting per-command even with `gh` already logged in.

That builds, creates a GitHub Release tagged with the new version, and
uploads the installer + the `latest.yml`/`.blockmap` files every installed
copy checks against. Only the NSIS installer is built (the portable `.exe`
target was removed 2026-10-26 — it has no installed app for electron-updater
to silently replace, and users downloading it instead of the installer was
exactly what auto-update was meant to make unnecessary). The installer's
output filename is pinned to `KickPulse-Desktop-Setup.exe` (no version in the
name, via `build.nsis.artifactName`) so
`github.com/HerbalSalad/kickpulse-desktop/releases/latest/download/KickPulse-Desktop-Setup.exe`
always resolves to the current release with no link update needed per
version — that's the URL the website's own download button uses.

## Known limitations

- **Fullscreen-exclusive games** can hide the overlay. Use borderless or
  windowed mode.
- **OBS Game Capture doesn't include the overlay**, because it captures only
  the game's own frames. Display Capture does.
- **Some Govee models don't report their state**, so an effect can't always
  restore exactly what they were showing.
