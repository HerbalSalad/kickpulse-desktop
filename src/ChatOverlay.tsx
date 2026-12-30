// Chat over the game, like subtitles. Which messages to show is decided in
// electron/overlay-chat.ts; this only draws them and takes them away again.
import { useEffect, useRef, useState } from 'react';
import { renderChatContent } from './lib/chatEmotes';

const OUTLINE = '0 0 3px #000, 0 1px 3px #000, 1px 0 2px #000, -1px 0 2px #000';
const CSS = `
@keyframes chat-in { from { opacity: 0; transform: translateY(8px); } }
@keyframes chat-out { to { opacity: 0; } }
.chat-line .chat-text { overflow-wrap: anywhere; display: -webkit-box; -webkit-box-orient: vertical; -webkit-line-clamp: 3; overflow: hidden; }`;

export default function ChatOverlay() {
  const [options, setOptions] = useState<ChatOverlayOptions | null>(null);
  const [messages, setMessages] = useState<ChatFeedMessage[]>([]);
  const optionsRef = useRef<ChatOverlayOptions | null>(null);

  useEffect(() => {
    const timers = new Set<ReturnType<typeof setTimeout>>();
    const remove = (id: string) => setMessages((list) => list.filter((m) => m.id !== id));
    const stops = [
      window.kickpulseOverlay.onChatOptions((next) => {
        optionsRef.current = next;
        setOptions(next);
        if (!next.enabled) setMessages([]);
      }),
      window.kickpulseOverlay.onChatMessage((msg) => {
        const o = optionsRef.current;
        if (!o) return;
        setMessages((list) => [...list.filter((m) => m.id !== msg.id), msg].slice(-o.lines));
        const timer = setTimeout(() => { timers.delete(timer); remove(msg.id); }, o.seconds * 1000);
        timers.add(timer);
      }),
      window.kickpulseOverlay.onChatRemoved((id) => (id === null ? setMessages([]) : remove(id))),
    ];
    return () => { stops.forEach((stop) => stop()); timers.forEach(clearTimeout); };
  }, []);

  if (!options?.enabled || !messages.length) return null;
  const [vertical, side] = options.position.split('-');
  const align = side === 'left' ? 'flex-start' : side === 'right' ? 'flex-end' : 'center';

  return (
    <div
      style={{
        position: 'absolute', left: '3%', right: '3%', [vertical === 'top' ? 'top' : 'bottom']: '5%',
        display: 'flex', flexDirection: 'column', alignItems: align, gap: Math.round(options.size * 0.22),
        fontFamily: "'Segoe UI', system-ui, sans-serif", fontSize: options.size, lineHeight: 1.3, fontWeight: 600,
        color: '#fff', textShadow: OUTLINE,
      }}
    >
      <style>{CSS}</style>
      {messages.map((m) => (
        <div
          key={m.id} className="chat-line"
          style={{
            maxWidth: side ? '36%' : '62%', boxSizing: 'border-box',
            padding: options.background ? '0.12em 0.5em' : 0, borderRadius: '0.3em',
            background: options.background ? 'rgba(0,0,0,0.55)' : 'transparent',
            animation: `chat-in 0.18s ease-out, chat-out 0.4s ease-in ${Math.max(0, options.seconds - 0.4)}s forwards`,
          }}
        >
          <div className="chat-text">
            <span style={{ color: m.color || '#a78bfa', fontWeight: 800 }}>{m.username}</span>
            {': '}
            <span dangerouslySetInnerHTML={{ __html: renderChatContent(m, Math.round(options.size * 1.25)) }} />
          </div>
        </div>
      ))}
    </div>
  );
}
