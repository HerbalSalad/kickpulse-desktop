import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ dir: '', canDecrypt: true }));
vi.mock('electron', () => ({
  app: { getPath: () => h.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (v: string) => Buffer.from(`locked:${v}`),
    decryptString: (b: Buffer) => {
      if (!h.canDecrypt) throw new Error('no key');
      return b.toString().replace('locked:', '');
    },
  },
}));

let store: typeof import('./store');
const file = () => path.join(h.dir, 'config.json');
const reopen = async () => { vi.resetModules(); store = await import('./store'); };

beforeEach(async () => {
  h.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-store-'));
  h.canDecrypt = true;
  await reopen();
});
afterEach(() => fs.rmSync(h.dir, { recursive: true, force: true }));

test('settings survive a restart and secrets are never written in plain text', async () => {
  store.saveConfig({ apiKey: 'KEY', obsPassword: 'PW', obsUrl: 'ws://x' });
  expect(fs.readFileSync(file(), 'utf8')).not.toMatch(/KEY|"PW"/);
  await reopen();
  expect(store.loadConfig()).toMatchObject({ apiKey: 'KEY', obsPassword: 'PW', obsUrl: 'ws://x' });
});

test('a damaged config.json is recovered from the backup', async () => {
  store.saveConfig({ apiKey: 'KEY', lightDevices: [{ id: '1', provider: 'wled', name: 'a', ip: 'b' }] });
  fs.writeFileSync(file(), fs.readFileSync(file(), 'utf8').slice(0, 60));
  await reopen();
  expect(store.loadConfig().apiKey).toBe('KEY');
  store.saveConfig({ trayHintShown: true });
  await reopen();
  expect(store.loadConfig()).toMatchObject({ apiKey: 'KEY', trayHintShown: true });
  expect(store.loadConfig().lightDevices).toHaveLength(1);
});

test('logging out leaves no copy of the key in the backup', () => {
  store.saveConfig({ apiKey: 'KEY' });
  store.saveConfig({ apiKey: null });
  expect(JSON.parse(fs.readFileSync(`${file()}.bak`, 'utf8')).apiKey).toBeNull();
});

test('a secret that cannot be decrypted right now is kept, not erased', async () => {
  store.saveConfig({ apiKey: 'KEY', obsPassword: 'OLD' });
  await reopen();
  h.canDecrypt = false;
  expect(store.loadConfig().apiKey).toBeNull();
  store.saveConfig({ trayHintShown: true });
  store.saveConfig({ obsPassword: 'NEW' }); // replaced on purpose
  store.saveConfig({ trayHintShown: false });
  h.canDecrypt = true;
  await reopen();
  expect(store.loadConfig()).toMatchObject({ apiKey: 'KEY', obsPassword: 'NEW' });
});

test('changing a loaded config object does not change the stored one', () => {
  store.saveConfig({ voiceRecognitionWords: ['a'] });
  store.loadConfig().voiceRecognitionWords.push('b');
  expect(store.loadConfig().voiceRecognitionWords).toEqual(['a']);
});

test('a pasted API key from an older version counts as signed out, other settings stay', async () => {
  store.saveConfig({ apiKey: 'kp_old', obsPassword: 'PW' });
  await reopen();
  expect(store.loadConfig()).toMatchObject({ apiKey: null, obsPassword: 'PW' });
  store.saveConfig({ trayHintShown: true });
  expect(JSON.parse(fs.readFileSync(file(), 'utf8')).apiKey).toBeNull();
});
