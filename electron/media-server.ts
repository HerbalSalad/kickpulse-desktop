// electron/media-server.ts — the actual mechanism behind "use locally
// hosted files." A tiny HTTP server bound to 127.0.0.1 that serves
// user-picked local files by a stable id — turning a local file path into
// a real http:// URL that ANY widget's existing "paste a URL" field
// (on the real website, or embedded in this app) can reference directly,
// with zero website-side changes needed at all.
//
// The port is deliberately FIXED, not auto-assigned/ephemeral — a local
// media URL gets pasted into a widget config and persisted on the website,
// so it has to keep resolving to the same port across app restarts, or
// every previously-configured reference would silently break. If the fixed
// port is already taken by something else, this surfaces a real error
// rather than silently falling back to a different port that would break
// already-saved URLs.

import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { pipeline } from 'node:stream';
import type { LocalMediaItem, MediaServerInfo } from './types';

const PORT = 47832;

const MIME_TYPES: Record<string, string> = {
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mov': 'video/quicktime',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
};

let server: http.Server | null = null;

/** Resolves a Range header against a file's size. null = no usable range, so
 *  send the whole file; 'unsatisfiable' = 416. */
export function parseRange(header: string | undefined, size: number): { start: number; end: number } | 'unsatisfiable' | null {
  const m = /^bytes=(\d*)-(\d*)$/.exec(header?.trim() ?? '');
  if (!m || (!m[1] && !m[2])) return null;
  if (!m[1]) { // "the last N bytes"
    const length = parseInt(m[2], 10);
    if (!length || !size) return 'unsatisfiable';
    return { start: Math.max(0, size - length), end: size - 1 };
  }
  const start = parseInt(m[1], 10);
  const end = m[2] ? Math.min(parseInt(m[2], 10), size - 1) : size - 1;
  if (start >= size) return 'unsatisfiable';
  return start > end ? null : { start, end };
}

// `port` is only ever overridden by tests — see this file's header.
export function startMediaServer(getLibrary: () => LocalMediaItem[], port = PORT): Promise<MediaServerInfo> {
  return new Promise((resolve, reject) => {
    if (server) {
      resolve({ port, baseUrl: `http://127.0.0.1:${port}` });
      return;
    }

    const srv = http.createServer((req, res) => {
      // CORS: a widget config's own value (e.g. this URL referenced from a
      // real OBS Browser Source) is a plain cross-origin <img>/<video>/
      // <audio> src — those don't need CORS headers to display at all.
      // This header only matters for the rare case something tries to read the response via
      // fetch()/canvas, and costs nothing to allow for local-only content.
      res.setHeader('Access-Control-Allow-Origin', '*');

      const match = (req.url || '/').match(/^\/media\/([^/?#]+)/);
      if (!match) {
        res.writeHead(404).end('Not found');
        return;
      }

      const item = getLibrary().find((i) => i.id === match[1]);
      if (!item) {
        res.writeHead(404).end('Unknown media id');
        return;
      }

      fs.stat(item.filePath, (err, stat) => {
        if (err || !stat.isFile()) {
          res.writeHead(404).end('File missing on disk');
          return;
        }

        const ext = path.extname(item.filePath).toLowerCase();
        const contentType = MIME_TYPES[ext] || 'application/octet-stream';
        const range = req.headers.range;

        // HTTP Range support matters for real playback — browsers/OBS
        // commonly seek video via Range requests, and a response that
        // doesn't support them can make a large local video fail to play
        // or scrub correctly.
        const part = parseRange(range, stat.size);
        if (part === 'unsatisfiable') {
          res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }).end();
          return;
        }
        res.writeHead(part ? 206 : 200, {
          'Accept-Ranges': 'bytes',
          'Content-Length': part ? part.end - part.start + 1 : stat.size,
          'Content-Type': contentType,
          ...(part ? { 'Content-Range': `bytes ${part.start}-${part.end}/${stat.size}` } : {}),
        });
        if (req.method === 'HEAD') {
          res.end();
          return;
        }
        // pipeline (not .pipe) — an unhandled read error (file deleted or
        // its drive unplugged mid-play) would take the whole app down, and a
        // viewer that disconnects early would leak the open file.
        pipeline(fs.createReadStream(item.filePath, part ?? {}), res, () => {});
      });
    });

    srv.on('error', (err) => {
      server = null;
      reject(err);
    });

    srv.listen(port, '127.0.0.1', () => {
      server = srv;
      resolve({ port, baseUrl: `http://127.0.0.1:${port}` });
    });
  });
}

export function stopMediaServer(): void {
  server?.close();
  server = null;
}
