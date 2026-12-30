// Chat shown over the game like subtitles (Overlay Display page). No Electron
// in here, so it can be tested on its own.
import type { ChatFeedMessage } from './chat-feed';

export type ChatOverlayPosition = 'bottom' | 'top' | 'bottom-left' | 'bottom-right' | 'top-left' | 'top-right';

export interface ChatOverlayOptions {
  enabled: boolean;
  position: ChatOverlayPosition;
  size: number; // px
  lines: number; // most messages on screen at once
  seconds: number; // how long each one stays
  background: boolean;
  hideCommands: boolean; // !commands and known bots
}

export const CHAT_OVERLAY_DEFAULTS: ChatOverlayOptions = {
  enabled: false, position: 'bottom', size: 28, lines: 3, seconds: 8, background: true, hideCommands: true,
};

const POSITIONS: ChatOverlayPosition[] = ['bottom', 'top', 'bottom-left', 'bottom-right', 'top-left', 'top-right'];
const BOTS = new Set(['kickpulse', 'kickpulsebot', 'botrix', 'kickbot', 'nightbot', 'streamelements', 'streamlabs', 'moobot', 'fossabot', 'wizebot']);

/** Fills in anything missing and keeps every number somewhere sensible. */
export function cleanChatOverlay(saved: Partial<ChatOverlayOptions> | null | undefined): ChatOverlayOptions {
  const o = { ...CHAT_OVERLAY_DEFAULTS, ...(saved && typeof saved === 'object' ? saved : {}) };
  const num = (v: unknown, min: number, max: number, fallback: number) =>
    (typeof v === 'number' && Number.isFinite(v) ? Math.min(max, Math.max(min, v)) : fallback);
  return {
    enabled: o.enabled === true,
    position: POSITIONS.includes(o.position) ? o.position : CHAT_OVERLAY_DEFAULTS.position,
    size: num(o.size, 12, 80, CHAT_OVERLAY_DEFAULTS.size),
    lines: Math.round(num(o.lines, 1, 10, CHAT_OVERLAY_DEFAULTS.lines)),
    seconds: num(o.seconds, 2, 60, CHAT_OVERLAY_DEFAULTS.seconds),
    background: o.background !== false,
    hideCommands: o.hideCommands !== false,
  };
}

export function showsInOverlay(msg: ChatFeedMessage, options: ChatOverlayOptions): boolean {
  if (!options.enabled || !msg.content.trim()) return false;
  if (!options.hideCommands) return true;
  return !msg.content.trimStart().startsWith('!')
    && !BOTS.has(msg.username.toLowerCase())
    && !msg.badges.some((b) => b.type === 'bot');
}
