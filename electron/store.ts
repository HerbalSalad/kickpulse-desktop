// electron/store.ts — local, persisted settings. Plain JSON file in
// Electron's own per-OS userData folder rather than a dependency like
// electron-store — this app has one small config object, so a hand-rolled
// read/write is less risk than pulling in a package whose current major
// version may be ESM-only (a real, known gotcha for several "electron-*"
// helper packages — see obs-websocket-js's own header comment).

import { app, safeStorage } from 'electron';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { CHAT_OVERLAY_DEFAULTS } from './overlay-chat';
import type { DesktopConfig, LocalMediaItem } from './types';

const DEFAULTS: DesktopConfig = {
  apiKey: null,
  localMediaLibrary: [],
  obsUrl: 'ws://127.0.0.1:4455',
  obsPassword: '',
  meldUrl: 'ws://127.0.0.1:13376',
  // Obzidian's own default — same port as real OBS (4455), deliberately,
  // since its Remote Control server speaks the same real protocol.
  obzidianUrl: 'ws://127.0.0.1:4455',
  obzidianPassword: '',
  broadcastAutoConnect: { obs: true, obzidian: false, meld: true },
  testHotkeysEnabled: false,
  overlayEnabled: true,
  overlaySound: true,
  overlayChat: CHAT_OVERLAY_DEFAULTS,
  overlayDisplayId: null,
  minimizeToTrayOnClose: true,
  trayHintShown: false,
  hueBridges: [],
  lightDevices: [],
  lightScenes: [],
  activeLightSceneId: null,
  lightReactions: [],
  voiceEnabled: false,
  voiceInputDeviceId: null,
  voiceStrictVocabulary: false,
  voiceRecognitionWords: [],
};

function configPath(): string {
  return path.join(app.getPath('userData'), 'config.json');
}

// Secrets at rest (2026-11-01) — apiKey and obsPassword used to be written
// to config.json in plain text; both are real credentials (the API key is
// the same bearer token the Stream Deck plugin uses, the OBS password often
// doubles as the one guarding the actual stream). safeStorage encrypts with
// the OS's own credential store (Windows DPAPI, tied to the logged-in user)
// — no key management of our own. ENC_PREFIX marks an already-encrypted
// value so a pre-existing plaintext config.json keeps reading correctly
// (decryptSecret just returns it as-is); the NEXT saveConfig() call
// re-writes it encrypted, so migration is automatic and lazy, no explicit
// migration step needed.
const ENC_PREFIX = 'enc:v1:';

function encryptSecret(value: string | null): string | null {
  if (value == null || value === '') return value;
  if (!safeStorage.isEncryptionAvailable()) return value; // best-effort — never lose the value just because encryption isn't available
  return ENC_PREFIX + safeStorage.encryptString(value).toString('base64');
}

function decryptSecret(value: string | null): string | null {
  if (value == null || !value.startsWith(ENC_PREFIX)) return value; // plaintext (pre-encryption config, or encryption was unavailable when saved)
  if (!safeStorage.isEncryptionAvailable()) return null; // can't decrypt without the OS keychain that encrypted it — treat as absent, not as ciphertext
  try {
    return safeStorage.decryptString(Buffer.from(value.slice(ENC_PREFIX.length), 'base64'));
  } catch {
    return null;
  }
}

const SECRET_FIELDS = ['apiKey', 'obsPassword', 'obzidianPassword'] as const;

// The decrypted config, kept in memory: voice recognition alone asks for it
// several times a second, and this process is the only writer.
let cached: DesktopConfig | null = null;
// Secrets the OS couldn't decrypt just now, still encrypted — written back
// untouched on save rather than being replaced by "nothing".
let lockedSecrets: Partial<Record<(typeof SECRET_FIELDS)[number], string>> = {};

const backupPath = () => `${configPath()}.bak`;

function parseConfigFile(file: string): Partial<DesktopConfig> {
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('not a settings object');
  return raw;
}

function readRawConfig(): Partial<DesktopConfig> {
  try {
    return parseConfigFile(configPath());
  } catch (err: any) {
    if (err?.code === 'ENOENT') return {}; // first run
    console.error('[store] config.json is damaged, using the backup —', err?.message || err);
  }
  // Keep the damaged file for a look, since the next save replaces it.
  try { fs.copyFileSync(configPath(), `${configPath()}.damaged`); } catch { /* best effort */ }
  try { return parseConfigFile(backupPath()); } catch { return {}; }
}

export function loadConfig(): DesktopConfig {
  if (cached) return structuredClone(cached);
  const merged: DesktopConfig = { ...DEFAULTS, ...readRawConfig() };
  lockedSecrets = {};
  // Decrypted in-memory shape — every existing caller already does
  // `loadConfig().apiKey` etc. expecting the real usable value, so this
  // stays the one place that knows about ENC_PREFIX at all.
  for (const field of SECRET_FIELDS) {
    const stored = merged[field];
    const value = decryptSecret(stored);
    if (value === null && stored) lockedSecrets[field] = stored;
    (merged as any)[field] = value ?? (field === 'apiKey' ? null : '');
  }
  // Versions before 0.2.29 could connect with a pasted API key. It can't open
  // the editors or link accounts, so it counts as signed out.
  if (merged.apiKey?.startsWith('kp_')) merged.apiKey = null;
  // Something couldn't be decrypted — try again next time rather than
  // remembering it as missing.
  if (Object.keys(lockedSecrets).length === 0) cached = structuredClone(merged);
  return merged;
}

export function saveConfig(partial: Partial<DesktopConfig>): DesktopConfig {
  const next = { ...loadConfig(), ...partial };
  const onDisk: any = { ...next };
  for (const field of SECRET_FIELDS) {
    if (field in partial) delete lockedSecrets[field]; // replaced on purpose
    onDisk[field] = lockedSecrets[field] ?? encryptSecret(next[field]) ?? (field === 'apiKey' ? null : '');
  }
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  const json = JSON.stringify(onDisk, null, 2);
  writeFileAtomic(configPath(), json);
  // Same contents, not the previous version — a backup that still held the
  // API key after logging out would be wrong.
  try { writeFileAtomic(backupPath(), json); } catch (err: any) { console.error('[store] backup failed —', err?.message || err); }
  cached = Object.keys(lockedSecrets).length ? null : structuredClone(next);
  return next;
}

// Writes beside the real file, then swaps it in — a crash or power cut
// part-way through leaves the old settings intact instead of half a file.
function writeFileAtomic(file: string, contents: string): void {
  const tmp = `${file}.tmp`;
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeFileSync(fd, contents, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  try {
    fs.renameSync(tmp, file);
  } catch {
    // Windows refuses the swap while antivirus/backup software has the file
    // open. Saving the plain way beats not saving.
    fs.writeFileSync(file, contents, 'utf8');
    fs.rmSync(tmp, { force: true });
  }
}

export function addLocalMediaItem(filePath: string): LocalMediaItem {
  const cfg = loadConfig();
  const item: LocalMediaItem = {
    id: crypto.randomUUID(),
    filePath,
    fileName: path.basename(filePath),
    addedAt: Date.now(),
  };
  saveConfig({ localMediaLibrary: [...cfg.localMediaLibrary, item] });
  return item;
}

export function removeLocalMediaItem(id: string): void {
  const cfg = loadConfig();
  saveConfig({ localMediaLibrary: cfg.localMediaLibrary.filter((i) => i.id !== id) });
}
