import { expect, test } from 'vitest';
import { CHAT_OVERLAY_DEFAULTS, cleanChatOverlay, showsInOverlay } from './overlay-chat';
import type { ChatFeedMessage } from './chat-feed';

const msg = (over: Partial<ChatFeedMessage>): ChatFeedMessage => ({
  id: '1', platform: 'kick', username: 'viewer', content: 'hello', color: null, badges: [], createdAt: '', ...over,
});

test('chat over the game is off until someone turns it on', () => {
  expect(cleanChatOverlay(undefined)).toEqual(CHAT_OVERLAY_DEFAULTS);
  expect(showsInOverlay(msg({}), cleanChatOverlay(null))).toBe(false);
});

test('damaged or extreme settings are brought back into range', () => {
  expect(cleanChatOverlay({ enabled: true, position: 'sideways' as any, size: 9999, lines: 0, seconds: NaN }))
    .toEqual({ ...CHAT_OVERLAY_DEFAULTS, enabled: true, size: 80, lines: 1 });
});

test('commands and bots are hidden unless asked for', () => {
  const on = cleanChatOverlay({ enabled: true });
  expect(showsInOverlay(msg({}), on)).toBe(true);
  expect(showsInOverlay(msg({ content: '  ' }), on)).toBe(false);
  const noise = [msg({ content: ' !clip' }), msg({ username: 'Nightbot' }), msg({ badges: [{ type: 'bot' }] })];
  expect(noise.map((m) => showsInOverlay(m, on))).toEqual([false, false, false]);
  expect(noise.map((m) => showsInOverlay(m, { ...on, hideCommands: false }))).toEqual([true, true, true]);
});
