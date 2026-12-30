import { afterEach, expect, test, vi } from 'vitest';
import { WebSocketServer } from 'ws';
import { openPersistentSocket } from './persistent-socket';
import { parsePrivmsg } from './twitch-irc';

const cleanup: (() => void)[] = [];
afterEach(() => { cleanup.splice(0).forEach((f) => f()); });

async function start(answersPings: boolean) {
  const server = new WebSocketServer({ port: 0, host: '127.0.0.1', autoPong: answersPings });
  let connections = 0;
  server.on('connection', () => { connections++; });
  await new Promise((r) => server.once('listening', r));
  const { port } = server.address() as { port: number };
  const socket = openPersistentSocket({
    url: `ws://127.0.0.1:${port}`, label: 'test', onOpen: () => {}, onMessage: () => {},
    timing: { checkMs: 20, idleMs: 40, deadMs: 200, retryMs: 20 },
  });
  cleanup.push(() => { socket.close(); server.clients.forEach((c) => c.terminate()); server.close(); });
  return { server, connections: () => connections };
}

test('a connection that has silently died is noticed and replaced', async () => {
  const s = await start(false);
  await vi.waitFor(() => expect(s.connections()).toBeGreaterThanOrEqual(2), { timeout: 2000 });
});

test('a quiet but healthy connection is left alone', async () => {
  const s = await start(true);
  await new Promise((r) => setTimeout(r, 700));
  expect(s.connections()).toBe(1);
});

test('reconnects after the server drops it, and stays closed once closed', async () => {
  const s = await start(true);
  await vi.waitFor(() => expect(s.connections()).toBe(1));
  s.server.clients.forEach((c) => c.terminate());
  await vi.waitFor(() => expect(s.connections()).toBe(2));
  cleanup[0]();
  await new Promise((r) => setTimeout(r, 150));
  expect(s.connections()).toBe(2);
});

test('Twitch chat lines parse, including /me', () => {
  const line = '@badges=moderator/1;color=#FF0000;display-name=Bob;emotes=25:0-4;id=abc :bob!bob@bob.tmi.twitch.tv PRIVMSG #chan :\x01ACTION Kappa hi: there\x01';
  expect(parsePrivmsg(line)).toMatchObject({ id: 'tw-abc', username: 'Bob', content: 'Kappa hi: there', color: '#FF0000', badges: [{ type: 'moderator', count: 1 }], emotesTag: '25:0-4' });
  expect(parsePrivmsg(':tmi.twitch.tv 001 justinfan1 :Welcome')).toBeNull();
});
