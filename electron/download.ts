// electron/download.ts — downloads one large file (the voice models), shared
// by voiceModels.ts and whisperModels.ts. The finished file only ever appears
// at `dest` once it's complete, so a cancelled or dropped download can never
// be mistaken for a working model.
import fs from 'node:fs';
import http from 'node:http';
import https from 'node:https';
import { pipeline } from 'node:stream/promises';

const STALL_MS = 30_000;
const MAX_REDIRECTS = 5;

function request(url: string, redirectsLeft: number, stallMs: number): Promise<http.IncomingMessage> {
  return new Promise((resolve, reject) => {
    const req = (url.startsWith('http:') ? http : https).get(url, (res) => {
      const { statusCode = 0, headers } = res;
      if (statusCode >= 300 && statusCode < 400 && headers.location) {
        res.resume();
        if (redirectsLeft <= 0) reject(new Error('Download failed: too many redirects'));
        else request(new URL(headers.location, url).href, redirectsLeft - 1, stallMs).then(resolve, reject);
        return;
      }
      if (statusCode !== 200) {
        res.resume();
        reject(new Error(`Download failed: HTTP ${statusCode}`));
        return;
      }
      resolve(res);
    });
    // Fires after this long with no data at all — not a limit on the total.
    req.setTimeout(stallMs, () => req.destroy(new Error('Download stalled — check your internet connection and try again')));
    req.on('error', reject);
  });
}

const inFlight = new Map<string, { promise: Promise<void>; listeners: Set<(pct: number) => void> }>();

/** A second request for the same file joins the download already running. */
export function downloadFile(url: string, dest: string, onProgress: (pct: number) => void, stallMs = STALL_MS): Promise<void> {
  const existing = inFlight.get(dest);
  if (existing) {
    existing.listeners.add(onProgress);
    return existing.promise;
  }
  const listeners = new Set([onProgress]);
  const promise = run(url, dest, (pct) => listeners.forEach((l) => l(pct)), stallMs).finally(() => inFlight.delete(dest));
  inFlight.set(dest, { promise, listeners });
  return promise;
}

async function run(url: string, dest: string, onProgress: (pct: number) => void, stallMs: number): Promise<void> {
  const tmp = `${dest}.download`;
  try {
    const res = await request(url, MAX_REDIRECTS, stallMs);
    const total = parseInt(res.headers['content-length'] || '0', 10);
    let loaded = 0;
    let lastPct = -1;
    res.on('data', (chunk) => {
      loaded += chunk.length;
      const pct = total > 0 ? Math.round((loaded / total) * 100) : 0;
      if (pct !== lastPct) onProgress(lastPct = pct);
    });
    await pipeline(res, fs.createWriteStream(tmp));
    if (total && loaded !== total) throw new Error('Download was cut short — please try again');
    fs.renameSync(tmp, dest);
  } catch (err) {
    fs.rmSync(tmp, { force: true });
    throw err;
  }
}
