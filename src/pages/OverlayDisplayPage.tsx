// src/pages/OverlayDisplayPage.tsx — 2026-10-18, direct request: "add some
// config for the screen overlay portion, so people actually know they have
// it setup, and maybe can choose what screen it triggers on, in case we
// dont get the right one." The always-on overlay window (electron/
// overlay-window.ts) used to silently grab screen.getPrimaryDisplay() with
// no way to change it and nothing on screen confirming it was even running
// — a real problem on any multi-monitor setup, since "Windows' primary
// display" and "the monitor OBS/the game is actually on" are two
// independent things that can easily disagree.
import { useEffect, useState } from 'react';
import { Monitor, Sparkles, Clapperboard, MessageSquare } from 'lucide-react';
import { Page, Loading, Section, Row, Select, Button, COLORS, Toggle } from '../components/ui';

export default function OverlayDisplayPage() {
  const [displays, setDisplays] = useState<DisplayOption[]>([]);
  const [configuredId, setConfiguredId] = useState<number | null>(null);
  const [current, setCurrent] = useState<DisplayOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [flashing, setFlashing] = useState(false);
  const [sceneError, setSceneError] = useState<string | null>(null);
  const [hotkeys, setHotkeys] = useState(false);
  const [enabled, setEnabled] = useState(true);
  const [sound, setSound] = useState(true);
  const [chat, setChat] = useState<ChatOverlayOptions | null>(null);

  const refresh = async () => {
    const [list, status] = await Promise.all([
      window.kickpulseDesktop.overlayListDisplays(),
      window.kickpulseDesktop.overlayGetCurrent(),
    ]);
    setDisplays(list);
    setConfiguredId(status.configuredId);
    setCurrent(status.current);
  };

  useEffect(() => {
    const settings = window.kickpulseDesktop.getConfig().then((cfg) => {
      setHotkeys(!!cfg.testHotkeysEnabled);
      setEnabled(cfg.overlayEnabled !== false);
      setSound(cfg.overlaySound !== false);
      setChat(cfg.overlayChat);
    });
    Promise.all([refresh(), settings]).finally(() => setLoading(false));
  }, []);

  const pick = async (id: number | null) => {
    const resolved = await window.kickpulseDesktop.overlaySetDisplay(id);
    setConfiguredId(id);
    setCurrent(resolved);
  };

  const toggleEnabled = async (next: boolean) => {
    setEnabled(next);
    setSceneError(null);
    await window.kickpulseDesktop.overlaySetOptions({ enabled: next });
  };

  const toggleSound = async (next: boolean) => {
    setSound(next);
    await window.kickpulseDesktop.overlaySetOptions({ sound: next });
  };

  const changeChat = async (patch: Partial<ChatOverlayOptions>) => {
    setChat((c) => c && { ...c, ...patch });
    await window.kickpulseDesktop.overlaySetOptions({ chat: patch });
  };

  const highlight = async () => {
    setFlashing(true);
    await window.kickpulseDesktop.overlayTestHighlight();
    setTimeout(() => setFlashing(false), 4000);
  };

  // Test a Scene Now (2026-10-19) — moved here from the old Home page,
  // direct feedback: "get rid of the test buttons, they can go to the
  // overlay display page as thats the only place they are really
  // relevant." Jumpscare's own test button was dropped outright, not moved
  // — not kept here either.
  const toggleHotkeys = async (next: boolean) => {
    setHotkeys(next);
    await window.kickpulseDesktop.setTestHotkeys(next);
  };

  const testScene = async () => {
    setSceneError(null);
    const res = await window.kickpulseDesktop.testScene();
    if (!res.ok) setSceneError(res.error || 'Could not play a scene');
  };

  if (loading) return <Loading />;

  return (
    <Page
      title="Overlay Display"
      icon={<Monitor size={22} color={COLORS.accent} />}
      subtitle="Jumpscares, Scenes and chat on your own screen, over your game. This doesn't change anything in OBS."
    >
      <Section title="Jumpscares and Scenes">
        <Toggle checked={enabled} onChange={toggleEnabled} label="Show jumpscares and Scenes on this PC" />
        <p style={{ fontSize: 12, color: COLORS.textDim, margin: '8px 0 14px' }}>
          {enabled
            ? current
              ? <>Showing on <strong>{current.label}</strong>.</>
              : 'Your chosen monitor isn’t connected right now, so this may be on your primary one.'
            : 'Off. Jumpscares and Scenes don’t show or make sound here. Your OBS browser sources still play as normal.'}
        </p>
        {enabled && (
          <>
            <Toggle checked={sound} onChange={toggleSound} label="Play their sound on this PC" />
            <p style={{ fontSize: 12, color: COLORS.textDim, margin: '8px 0 0' }}>
              If the same Scene or jumpscare is also a browser source in OBS, viewers can hear it twice: once from OBS and
              once through your desktop audio. Turn this off, or mute the browser source in OBS.
            </p>
          </>
        )}
      </Section>

      {chat && (
        <Section title="Chat over your game">
          <Toggle checked={chat.enabled} onChange={(enabled) => changeChat({ enabled })} label="Show chat on my screen, like subtitles" />
          <p style={{ fontSize: 12, color: COLORS.textDim, margin: '8px 0 14px' }}>
            Messages appear as they come in and fade away. Only you see them, unless OBS is capturing your whole display.
          </p>
          {chat.enabled && (
            <>
              <Row label="Position">
                <Select
                  value={chat.position} onChange={(position) => changeChat({ position })}
                  options={[
                    { value: 'bottom', label: 'Bottom (subtitles)' }, { value: 'top', label: 'Top' },
                    { value: 'bottom-left', label: 'Bottom left' }, { value: 'bottom-right', label: 'Bottom right' },
                    { value: 'top-left', label: 'Top left' }, { value: 'top-right', label: 'Top right' },
                  ]}
                />
              </Row>
              <Row label="Text size">
                <Select value={String(chat.size)} onChange={(v) => changeChat({ size: Number(v) })} options={choices(SIZES, chat.size, (n) => `${n}px`)} />
              </Row>
              <Row label="Messages at once">
                <Select value={String(chat.lines)} onChange={(v) => changeChat({ lines: Number(v) })} options={choices({ 1: '1', 2: '2', 3: '3', 5: '5', 8: '8' }, chat.lines, String)} />
              </Row>
              <Row label="Each one stays for">
                <Select value={String(chat.seconds)} onChange={(v) => changeChat({ seconds: Number(v) })} options={choices({ 4: '4 seconds', 6: '6 seconds', 8: '8 seconds', 12: '12 seconds', 20: '20 seconds', 30: '30 seconds' }, chat.seconds, (n) => `${n} seconds`)} />
              </Row>
              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'flex-start', gap: 10, margin: '12px 0 14px' }}>
                <Toggle checked={chat.background} onChange={(background) => changeChat({ background })} label="Dark background behind the text" />
                <Toggle checked={chat.hideCommands} onChange={(hideCommands) => changeChat({ hideCommands })} label="Hide !commands and bots" />
              </div>
              <Button onClick={() => window.kickpulseDesktop.overlayTestChat()}>
                <MessageSquare size={14} /> Show test messages
              </Button>
            </>
          )}
        </Section>
      )}

      <Section title="On your screen, on stream, or both?">
        <p style={{ fontSize: 12, color: COLORS.textDim, margin: 0 }}>
          Every jumpscare and Scene plays in both places if both are set up.
        </p>
        <ul style={{ fontSize: 12, color: COLORS.textDim, margin: '8px 0 0', paddingLeft: 18, lineHeight: 1.7 }}>
          <li><strong>Only you see it:</strong> leave this on and don’t add the browser source to OBS. Capture your game, not your whole display.</li>
          <li><strong>Only viewers see it:</strong> add the browser source to OBS and turn this off.</li>
          <li><strong>Both:</strong> add the browser source, leave this on, and capture your game. With Display Capture the overlay is already in the picture, so skip the browser source or it shows twice.</li>
        </ul>
      </Section>

      <Section title="Test a Scene">
        <Button onClick={testScene} disabled={!enabled}>
          <Clapperboard size={14} /> Test a Scene Now
        </Button>
        <p style={{ fontSize: 11, color: COLORS.textFaint, marginTop: 8, marginBottom: 0 }}>
          Plays the first Pulse Scene on your account (website → Scenes) with placeholder text — or a bundled
          sample scene if you haven't built one yet — on the real overlay window above, so you can confirm both
          that it looks right AND that it's showing up on the monitor you expect.
        </p>
        <div style={{ marginTop: 12 }}>
          <Toggle checked={hotkeys} onChange={toggleHotkeys} label="Test shortcuts: Ctrl+Alt+S plays a scene, Ctrl+Alt+J a jumpscare" />
          <p style={{ fontSize: 11, color: COLORS.textFaint, margin: '6px 0 0' }}>
            These work everywhere, even mid-stream in another program, so leave them off unless you're testing.
          </p>
        </div>
        {sceneError && <div style={{ color: '#f87171', fontSize: 13, marginTop: 8 }}>{sceneError}</div>}
      </Section>

      <Section title="Which screen?">
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
          <Button onClick={highlight} disabled={flashing || !(enabled || chat?.enabled)}>
            <Sparkles size={14} />{flashing ? 'Check your monitors…' : 'Highlight This Screen'}
          </Button>
          <span style={{ fontSize: 11, color: COLORS.textFaint }}>Flashes a banner for 4 seconds on the monitor the overlay is using.</span>
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          <OptionRow
            label="Follow Windows' Primary Display (recommended)"
            hint="Automatically follows whichever monitor Windows currently calls primary, even if that changes later"
            selected={configuredId === null}
            onClick={() => pick(null)}
          />
          {displays.map((d) => (
            <OptionRow key={d.id} label={d.label} selected={configuredId === d.id} onClick={() => pick(d.id)} />
          ))}
        </div>
        {displays.length <= 1 && (
          <p style={{ fontSize: 11, color: COLORS.textFaint, marginTop: 10, marginBottom: 0 }}>
            Only one monitor detected right now — this list fills in with every connected display.
          </p>
        )}
      </Section>

      <Section title="Known limitation">
        <p style={{ fontSize: 12, color: COLORS.textDim, margin: 0 }}>
          This only reliably draws over borderless/windowed games (and anything running in a normal desktop
          compositor). A true fullscreen-exclusive game bypasses that entirely and the overlay may simply not
          appear above it — try switching the game to borderless/windowed mode if jumpscares or Scenes don't show
          up while playing.
        </p>
      </Section>
    </Page>
  );
}

const SIZES = { 20: 'Small', 28: 'Medium', 38: 'Large', 50: 'Extra large' };

/** The usual choices, plus the current value if it's something else. */
function choices(labels: Record<number, string>, current: number, name: (n: number) => string): { value: string; label: string }[] {
  return Object.entries({ [current]: name(current), ...labels }).map(([value, label]) => ({ value, label }));
}

function OptionRow({ label, hint, selected, onClick }: { label: string; hint?: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: 'flex', alignItems: 'center', gap: 10, width: '100%', textAlign: 'left',
        padding: '10px 14px', borderRadius: 10, cursor: 'pointer',
        background: selected ? COLORS.accentDim : 'rgba(255,255,255,0.03)',
        border: `1px solid ${selected ? COLORS.accent : COLORS.border}`,
      }}
    >
      <span style={{
        width: 16, height: 16, borderRadius: '50%', flexShrink: 0, border: `2px solid ${selected ? COLORS.accent : COLORS.textFaint}`,
        display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}>
        {selected && <span style={{ width: 8, height: 8, borderRadius: '50%', background: COLORS.accent }} />}
      </span>
      <span>
        <div style={{ fontSize: 13, color: COLORS.text }}>{label}</div>
        {hint && <div style={{ fontSize: 11, color: COLORS.textFaint, marginTop: 2 }}>{hint}</div>}
      </span>
    </button>
  );
}
