// electron/twitch-irc.ts — anonymous, read-only Twitch IRC-over-WebSocket
// connection (justinfan###, no auth needed to read public chat), ported
// from the website's own useTwitchIRC (kickpulse-new's
// src/hooks/useChatOverlay.ts) so the Live Chat & Event Feed page
// (src/pages/LiveChatPage.tsx) can show Twitch chat the same way Chat
// Overlay/Scrolling Chat already do on the website.
//
// Twitch chat was never part of this app's own WS hub fan-out (see
// ws-client.ts's header) — the server deliberately never forwards
// channel.chat.message over that connection, same reason the website's own
// chat widgets talk to Twitch IRC directly instead of through the server.
// This is a plain Node port of that same anonymous connection — same
// "dumb, no business logic" split ws-client.ts already established:
// main.ts owns what happens with a parsed message.

import { openPersistentSocket } from './persistent-socket';

export interface TwitchChatMessage {
  id: string;
  username: string;
  content: string;
  color: string | null;
  badges: { type: string; count: number }[];
  createdAt: string;
  // emotesTag — Twitch's raw IRC `emotes` tag ("id:start-end,start-end/id2:
  // ...", byte offsets into `content`), kept as-is rather than parsed here —
  // the renderer does the actual id->position->img splicing (see
  // src/lib/chatEmotes.ts), same split this app already has between main
  // process (transport) and renderer (render).
  emotesTag: string | null;
}

export interface TwitchIrcHandle {
  close: () => void;
}

export function connectTwitchIrc(channelName: string, onMessage: (msg: TwitchChatMessage) => void): TwitchIrcHandle {
  const channel = `#${channelName.toLowerCase()}`;
  return openPersistentSocket({
    url: 'wss://irc-ws.chat.twitch.tv:443',
    label: 'twitch irc',
    onOpen: (ws) => {
      ws.send('CAP REQ :twitch.tv/commands twitch.tv/tags');
      ws.send(`NICK justinfan${Math.floor(Math.random() * 89999) + 10000}`);
      ws.send(`JOIN ${channel}`);
      console.log(`[twitch irc] joined ${channel}`);
    },
    onMessage: (data, ws) => {
      for (const raw of data.split('\r\n')) {
        if (!raw) continue;
        if (raw.startsWith('PING')) { ws.send(raw.replace('PING', 'PONG')); continue; }
        const msg = parsePrivmsg(raw);
        if (msg) onMessage(msg);
      }
    },
  });
}

export function parsePrivmsg(raw: string): TwitchChatMessage | null {
  const m = raw.match(/^(?:@([^\s]*) )?:([^!]+)![^ ]+ PRIVMSG #\S+ :(.*)$/);
  if (!m) return null;
  const [, tagsStr, rawNick, content] = m;
  // "/me waves" arrives wrapped as \x01ACTION waves\x01 — emote offsets are
  // already relative to the text inside the wrapper.
  const text = content.replace(/^\x01ACTION ([\s\S]*?)\x01?$/, '$1').trimEnd();

  const tags: Record<string, string> = {};
  if (tagsStr) tagsStr.split(';').forEach((t) => {
    const eq = t.indexOf('=');
    if (eq > -1) tags[t.slice(0, eq)] = t.slice(eq + 1);
  });

  const badges = (tags['badges'] || '').split(',').filter(Boolean)
    .map((b) => { const [type, count] = b.split('/'); return { type, count: parseInt(count, 10) || 0 }; });

  return {
    id: tags['id'] ? `tw-${tags['id']}` : `tw-${Date.now()}-${Math.random()}`,
    username: tags['display-name'] || rawNick,
    content: text,
    color: tags['color'] || null,
    badges,
    createdAt: new Date().toISOString(),
    emotesTag: tags['emotes'] || null,
  };
}
