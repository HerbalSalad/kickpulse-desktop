import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { downloadFile } from './download';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-dl-'));
let base = '';
let hits = 0;
const srv = http.createServer((req, res) => {
  if (req.url === '/moved') return void res.writeHead(302, { location: '/file' }).end();
  if (req.url === '/stall') { res.writeHead(200, { 'content-length': 100 }); return void res.write('abc'); }
  if (req.url === '/cut') { res.writeHead(200, { 'content-length': 100 }); res.write('abc'); return void setTimeout(() => res.destroy(), 20); }
  if (req.url === '/file') { hits++; return void setTimeout(() => res.writeHead(200, { 'content-length': 5 }).end('hello'), 30); }
  res.writeHead(404).end();
});
beforeAll(async () => { await new Promise<void>((r) => srv.listen(0, '127.0.0.1', r)); base = `http://127.0.0.1:${(srv.address() as AddressInfo).port}`; });
afterAll(() => { srv.closeAllConnections(); srv.close(); fs.rmSync(dir, { recursive: true, force: true }); });

test('follows redirects, and two requests share one download', async () => {
  const dest = path.join(dir, 'ok');
  const seen: number[] = [];
  await Promise.all([downloadFile(`${base}/moved`, dest, (p) => seen.push(p)), downloadFile(`${base}/moved`, dest, () => {})]);
  expect(fs.readFileSync(dest, 'utf8')).toBe('hello');
  expect(seen).toEqual([100]);
  expect(hits).toBe(1);
});

test.each(['/stall', '/cut', '/nope'])('%s fails cleanly and leaves nothing behind', async (url) => {
  const dest = path.join(dir, `bad${url.slice(1)}`);
  await expect(downloadFile(base + url, dest, () => {}, 150)).rejects.toThrow();
  expect(fs.readdirSync(dir).filter((f) => f.startsWith('bad'))).toEqual([]);
});
