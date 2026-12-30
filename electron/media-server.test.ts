import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { afterAll, beforeAll, expect, test } from 'vitest';
import { startMediaServer, stopMediaServer } from './media-server';

const PORT = 47999; // not the real one — the installed app may be running
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kp-media-'));
const filePath = path.join(dir, 'a.mp4');

beforeAll(async () => {
  fs.writeFileSync(filePath, '0123456789');
  await startMediaServer(() => [{ id: 'a', filePath, fileName: 'a.mp4', addedAt: 0 }, { id: 'dir', filePath: dir, fileName: 'dir', addedAt: 0 }], PORT);
});
afterAll(() => { stopMediaServer(); fs.rmSync(dir, { recursive: true, force: true }); });

function get(url: string, headers: http.OutgoingHttpHeaders = {}, method = 'GET'): Promise<{ status: number; body: string; headers: http.IncomingHttpHeaders }> {
  return new Promise((resolve, reject) => {
    http.request({ host: '127.0.0.1', port: PORT, path: url, headers, method, agent: false }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode!, body, headers: res.headers }));
    }).on('error', reject).end();
  });
}

test('serves files, ranges and HEAD', async () => {
  expect(await get('/media/a?v=1')).toMatchObject({ status: 200, body: '0123456789' });
  expect(await get('/media/a', { range: 'bytes=2-4' })).toMatchObject({ status: 206, body: '234', headers: { 'content-range': 'bytes 2-4/10' } });
  expect(await get('/media/a', { range: 'bytes=-3' })).toMatchObject({ status: 206, body: '789' });
  expect(await get('/media/a', { range: 'bytes=5-999' })).toMatchObject({ status: 206, body: '56789' });
  expect(await get('/media/a', {}, 'HEAD')).toMatchObject({ status: 200, body: '', headers: { 'content-length': '10' } });
});

test('requests that used to crash the app get an ordinary answer', async () => {
  expect((await get('//')).status).toBe(404);
  expect((await get('/media/a', { range: 'bytes=99-5' })).status).toBe(416);
  expect((await get('/media/a', { range: 'bytes=5-2' })).status).toBe(200);
  expect((await get('/media/dir')).status).toBe(404);
  expect((await get('/media/nope')).status).toBe(404);
  expect((await get('/media/a')).status).toBe(200); // still alive
});
