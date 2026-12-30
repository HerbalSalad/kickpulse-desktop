// electron/persistent-socket.ts — one WebSocket that stays connected: shared
// by ws-client.ts (KickPulse's own hub) and twitch-irc.ts. Handles the case
// 'close' alone never does — a connection that died silently (PC slept,
// Wi-Fi changed, router dropped it) never fires 'close' at all, so the app
// looked connected while every alert and chat message was quietly lost.
import WebSocket from 'ws';

export interface PersistentSocketOptions {
  url: string;
  label: string;
  onOpen: (ws: WebSocket) => void;
  onMessage: (data: string, ws: WebSocket) => void;
  /** Overridable for tests only. */
  timing?: { checkMs?: number; idleMs?: number; deadMs?: number; retryMs?: number };
}

const MAX_RETRY_MS = 30_000;

export function openPersistentSocket({ url, label, onOpen, onMessage, timing = {} }: PersistentSocketOptions): { close: () => void } {
  // Idle for 45s -> ask "still there?" (a standard WebSocket ping every
  // server must answer). Still nothing by 90s -> it's gone, reconnect.
  const { checkMs = 15_000, idleMs = 45_000, deadMs = 90_000, retryMs = 3000 } = timing;
  let ws: WebSocket | null = null;
  let retryTimer: NodeJS.Timeout | undefined;
  let watchdog: NodeJS.Timeout | undefined;
  let retryDelay = retryMs;
  let closed = false;

  const connect = () => {
    if (closed) return;
    const sock = new WebSocket(url, { handshakeTimeout: 15_000 });
    ws = sock;
    let lastHeard = Date.now();
    const alive = () => { lastHeard = Date.now(); };

    sock.on('open', () => {
      alive();
      retryDelay = retryMs;
      onOpen(sock);
      watchdog = setInterval(() => {
        const idle = Date.now() - lastHeard;
        if (idle > deadMs) {
          console.warn(`[${label}] connection went silent, reconnecting`);
          sock.terminate();
        } else if (idle > idleMs) {
          sock.ping();
        }
      }, checkMs);
    });
    sock.on('message', (data) => { alive(); onMessage(data.toString(), sock); });
    sock.on('ping', alive);
    sock.on('pong', alive);
    sock.on('error', (err) => console.error(`[${label}] error`, err.message)); // 'close' always follows
    sock.on('close', () => {
      clearInterval(watchdog);
      if (closed) return;
      retryTimer = setTimeout(connect, retryDelay);
      retryDelay = Math.min(retryDelay * 2, MAX_RETRY_MS);
    });
  };
  connect();

  return {
    close: () => {
      closed = true;
      clearTimeout(retryTimer);
      clearInterval(watchdog);
      ws?.close();
      ws = null;
    },
  };
}
