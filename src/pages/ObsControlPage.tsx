// src/pages/ObsControlPage.tsx — "Broadcast Software" in the sidebar.
// Connects to OBS, Obzidian or Meld Studio through each one's own built-in
// control protocol: switch scenes, show/hide sources, start/stop streaming
// and recording. Pulse Engine rules can trigger the same things (see
// electron/ipc/broadcast.ts).
import { useEffect, useState, type ReactNode } from 'react';
import { Radio, Circle, Play, Square, Video } from 'lucide-react';
import { Page, Section, Row, TextInput, Button, Toggle, COLORS } from '../components/ui';
import { errorText } from '../lib/attempt';

const api = window.kickpulseDesktop;
type Result = { ok: boolean; error?: string };

const Strong = ({ children }: { children: ReactNode }) => <strong style={{ color: COLORS.text }}>{children}</strong>;

// OBS and Obzidian speak the same protocol, so they share one panel and
// differ only in this.
const OBS_PROGRAM = {
  name: 'OBS',
  steps: [
    <>Open OBS → <Strong>Tools</Strong> → <Strong>WebSocket Server Settings</Strong></>,
    <>Check <Strong>"Enable WebSocket server"</Strong> if it isn't already</>,
    <>Click <Strong>"Show Connect Info"</Strong> and copy the Server Password shown there</>,
    <>Paste it below and hit Connect — the default address below already matches OBS's own default</>,
  ],
  passwordHint: 'From Show Connect Info — blank only if you unchecked Enable Authentication',
  wrongPassword: 'Wrong password. In OBS: Tools → WebSocket Server Settings → Show Connect Info, then copy the Server Password shown there (not your OBS login, if you have one).',
  unreachable: 'Couldn\'t reach OBS. Make sure OBS is open and Tools → WebSocket Server Settings → "Enable WebSocket server" is checked — then try again.',
  saved: (cfg: DesktopConfig) => ({ url: cfg.obsUrl, password: cfg.obsPassword }),
  getStatus: api.obsGetStatus, onStatus: api.onObsStatus, connect: api.obsConnect, disconnect: api.obsDisconnect,
  switchScene: api.obsSwitchScene, getSceneItems: api.obsGetSceneItems, toggleSource: api.obsToggleSource,
  startStream: api.obsStartStream, stopStream: api.obsStopStream, startRecord: api.obsStartRecord, stopRecord: api.obsStopRecord,
};
const OBZIDIAN_PROGRAM: typeof OBS_PROGRAM = {
  name: 'Obzidian',
  steps: [
    <>Open Obzidian → <Strong>Settings</Strong> → <Strong>Remote Control</Strong></>,
    <>Check <Strong>"Enable"</Strong> if it isn't already</>,
    <>Copy the password shown there</>,
    <>Paste it below and hit Connect — the default address below already matches Obzidian's own default</>,
  ],
  passwordHint: "From Obzidian's own Settings → Remote Control",
  wrongPassword: 'Wrong password. In Obzidian: Settings → Remote Control, then copy the password shown there.',
  unreachable: 'Couldn\'t reach Obzidian. Make sure it\'s open and Settings → Remote Control → "Enable" is checked — then try again.',
  saved: (cfg) => ({ url: cfg.obzidianUrl, password: cfg.obzidianPassword }),
  getStatus: api.obzidianGetStatus, onStatus: api.onObzidianStatus, connect: api.obzidianConnect, disconnect: api.obzidianDisconnect,
  switchScene: api.obzidianSwitchScene, getSceneItems: api.obzidianGetSceneItems, toggleSource: api.obzidianToggleSource,
  startStream: api.obzidianStartStream, stopStream: api.obzidianStopStream, startRecord: api.obzidianStartRecord, stopRecord: api.obzidianStopRecord,
};

const TABS = [['obs', 'OBS'], ['obzidian', 'Obzidian'], ['meld', 'Meld Studio']] as const;

export default function ObsControlPage() {
  const [tab, setTab] = useState<(typeof TABS)[number][0]>('obs');
  return (
    <Page
      title="Broadcast Software"
      icon={<Video size={22} color={COLORS.accent} />}
      subtitle="Switch scenes, show or hide sources, and start or stop streaming and recording, from here or from a Pulse Engine rule."
    >
      <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
        {TABS.map(([id, label]) => (
          <Button key={id} variant={tab === id ? 'primary' : undefined} onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>
      {tab === 'obs' && <ObsProtocolPanel key="obs" program={OBS_PROGRAM} />}
      {tab === 'obzidian' && <ObsProtocolPanel key="obzidian" program={OBZIDIAN_PROGRAM} />}
      {tab === 'meld' && <MeldPanel />}
    </Page>
  );
}

function ObsProtocolPanel({ program }: { program: typeof OBS_PROGRAM }) {
  const [status, setStatus] = useState<ObsStatus | null>(null);
  const [url, setUrl] = useState('ws://127.0.0.1:4455');
  const [password, setPassword] = useState('');
  const [selected, setSelected] = useSelectedScene(status?.currentScene, status?.scenes.map((s) => s.sceneName));
  const [items, setItems] = useState<ObsSceneItemInfo[]>([]);
  const [itemsLoading, setItemsLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getConfig().then((cfg) => {
      const saved = program.saved(cfg);
      if (saved.url) setUrl(saved.url);
      setPassword(saved.password || '');
    }).catch(() => {});
    program.getStatus().then(setStatus).catch(() => {});
    return program.onStatus(setStatus);
  }, [program]);

  useEffect(() => {
    if (!status?.connected || !selected) { setItems([]); return; }
    let stale = false; // a slow answer for the previous scene must not replace this one's
    setItemsLoading(true);
    program.getSceneItems(selected)
      .then((list) => { if (!stale) setItems(list); })
      .catch(() => { if (!stale) setItems([]); })
      .finally(() => { if (!stale) setItemsLoading(false); });
    return () => { stale = true; };
  }, [program, status?.connected, selected, status?.currentScene]);

  if (!status?.connected) {
    return (
      <ConnectForm
        name={program.name} steps={program.steps} status={status}
        problem={status?.errorCode === 4009 ? program.wrongPassword : program.unreachable}
        onConnect={() => program.connect(url, password)}
      >
        <Row label="Server URL"><TextInput value={url} onChange={setUrl} /></Row>
        <Row label="Password" hint={program.passwordHint}><TextInput value={password} onChange={setPassword} password placeholder="•••" /></Row>
      </ConnectForm>
    );
  }

  const toggleSource = async (item: ObsSceneItemInfo) => {
    if (!selected) return;
    const show = (enabled: boolean) =>
      setItems((prev) => prev.map((i) => (i.sceneItemId === item.sceneItemId ? { ...i, sceneItemEnabled: enabled } : i)));
    show(!item.sceneItemEnabled);
    if (!await succeeded(program.toggleSource(selected, item.sceneItemId, !item.sceneItemEnabled), setError)) show(item.sceneItemEnabled);
  };

  return (
    <>
      <ConnectedBar name={program.name} detail={`Live scene: ${status.currentScene || '—'}`} onDisconnect={program.disconnect} />
      <StreamAndRecord status={status} streamMs={status.streamDurationMs} recordMs={status.recordDurationMs} controls={program} />
      <ErrorNote text={error} />
      <div style={{ display: 'flex', gap: 16 }}>
        <SceneList
          scenes={status.scenes.map((s) => ({ id: s.sceneName, name: s.sceneName }))}
          live={status.currentScene} selected={selected}
          onPick={(name) => { setSelected(name); succeeded(program.switchScene(name), setError); }}
        />
        <Section title={`Sources${selected ? ` in "${selected}"` : ''}`} style={{ flex: 1, margin: 0 }}>
          {itemsLoading && <Dim>Loading…</Dim>}
          {!itemsLoading && items.length === 0 && <Dim>No sources in this scene.</Dim>}
          {items.map((item) => (
            <Row key={item.sceneItemId} label={item.sourceName}>
              <Toggle checked={item.sceneItemEnabled} onChange={() => toggleSource(item)} />
            </Row>
          ))}
        </Section>
      </div>
    </>
  );
}

const MELD_STEPS = [
  <>Open Meld Studio → <Strong>Settings</Strong> → <Strong>WebChannel API</Strong></>,
  <>Turn it on if it isn't already</>,
  <>Hit Connect below — the default address already matches Meld's own default (no password needed at all)</>,
];
const MELD_CONTROLS = {
  startStream: api.meldStartStream, stopStream: api.meldStopStream, startRecord: api.meldStartRecord, stopRecord: api.meldStopRecord,
};

function MeldPanel() {
  const [status, setStatus] = useState<MeldStatus | null>(null);
  const [url, setUrl] = useState('ws://127.0.0.1:13376');
  const [selected, setSelected] = useSelectedScene(status?.currentSceneId, status?.scenes.map((s) => s.sceneId));
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.getConfig().then((cfg) => { if (cfg.meldUrl) setUrl(cfg.meldUrl); }).catch(() => {});
    api.meldGetStatus().then(setStatus).catch(() => {});
    return api.onMeldStatus(setStatus);
  }, []);

  if (!status?.connected) {
    return (
      <ConnectForm
        name="Meld Studio" steps={MELD_STEPS} status={status}
        problem="Couldn't reach Meld Studio. Make sure it's open and Settings → WebChannel API is turned on — then try again."
        onConnect={() => api.meldConnect(url)}
      >
        <Row label="Server URL"><TextInput value={url} onChange={setUrl} /></Row>
      </ConnectForm>
    );
  }

  const layers = status.layers.filter((l) => l.sceneId === selected);
  const setLayerVisible = async (layerId: string, visible: boolean) => {
    const show = (v: boolean) =>
      setStatus((prev) => prev && { ...prev, layers: prev.layers.map((l) => (l.layerId === layerId ? { ...l, visible: v } : l)) });
    show(visible);
    if (!await succeeded(api.meldSetLayerVisible(layerId, visible), setError)) show(!visible);
  };

  return (
    <>
      <ConnectedBar name="Meld Studio" onDisconnect={api.meldDisconnect} />
      <StreamAndRecord status={status} controls={MELD_CONTROLS} />
      <ErrorNote text={error} />
      <div style={{ display: 'flex', gap: 16 }}>
        <SceneList
          scenes={status.scenes.map((s) => ({ id: s.sceneId, name: s.sceneName }))}
          live={status.currentSceneId} selected={selected}
          onPick={(id) => { setSelected(id); succeeded(api.meldSwitchScene(id), setError); }}
        />
        <Section title={`Layers${selected ? ` in "${status.scenes.find((s) => s.sceneId === selected)?.sceneName ?? ''}"` : ''}`} style={{ flex: 1, margin: 0 }}>
          {layers.length === 0 && <Dim>No layers in this scene.</Dim>}
          {layers.map((l) => (
            <Row key={l.layerId} label={l.layerName}>
              <Toggle checked={l.visible} onChange={(v) => setLayerVisible(l.layerId, v)} />
            </Row>
          ))}
        </Section>
      </div>
    </>
  );
}

// ───────── shared by both panels ─────────

/** The scene whose sources are listed: the live one until another is picked,
 *  and again if the picked one is renamed or deleted. */
function useSelectedScene(live: string | null | undefined, existing: string[] | undefined) {
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => {
    if (live && (!picked || !existing?.includes(picked))) setPicked(live);
  }, [live, existing?.join('\n')]);
  return [picked, setPicked] as const;
}

async function succeeded(call: Promise<Result>, setError: (e: string | null) => void): Promise<boolean> {
  setError(null);
  const res = await call.catch((err): Result => ({ ok: false, error: errorText(err) }));
  if (!res.ok) setError(res.error || "That didn't work");
  return res.ok;
}

const Dim = ({ children }: { children: ReactNode }) => <div style={{ fontSize: 12, color: COLORS.textDim }}>{children}</div>;

const ERROR_BOX = { borderRadius: 8, background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)' };
function ErrorNote({ text }: { text: string | null }) {
  return text ? <div style={{ ...ERROR_BOX, margin: '6px 0', padding: '8px 10px', color: '#fca5a5', fontSize: 12 }}>{text}</div> : null;
}

function ConnectForm({ name, steps, status, problem, onConnect, children }: {
  name: string;
  steps: ReactNode[];
  status: { connecting: boolean; retrying?: boolean; error?: string } | null;
  problem: string; // what to do about it, shown above the raw error
  onConnect: () => Promise<unknown>;
  children: ReactNode;
}) {
  const [busy, setBusy] = useState(false);
  const connect = async () => {
    setBusy(true);
    await onConnect().catch(() => {}); // a failure arrives in `status`
    setBusy(false);
  };
  return (
    <Section title={`Connect to ${name}`}>
      <div style={{
        display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, color: COLORS.textDim,
        background: COLORS.panel, border: `1px solid ${COLORS.border}`, borderRadius: 10, padding: '12px 14px', marginBottom: 14,
      }}>
        <div style={{ fontWeight: 600, color: COLORS.text, marginBottom: 2 }}>One-time setup, in {name} itself:</div>
        {steps.map((step, i) => <div key={i}>{i + 1}. {step}</div>)}
      </div>
      {children}
      <Button variant="primary" onClick={connect} disabled={busy} style={{ marginTop: 8 }}>{busy || status?.connecting ? 'Connecting…' : 'Connect'}</Button>
      {/* The app retries on its own after a launch and when a connection drops. */}
      {status?.retrying && (
        <div style={{ marginTop: 10, fontSize: 12, color: COLORS.textDim }}>
          Waiting for {name}. This connects by itself as soon as {name} is open.
        </div>
      )}
      {status?.error && !status.retrying && (
        <div style={{ ...ERROR_BOX, marginTop: 10, padding: '10px 12px' }}>
          <div style={{ color: '#fca5a5', fontSize: 13, fontWeight: 600 }}>{problem}</div>
          <div style={{ color: COLORS.textDim, fontSize: 11, marginTop: 4 }}>({status.error})</div>
        </div>
      )}
    </Section>
  );
}

function ConnectedBar({ name, detail, onDisconnect }: { name: string; detail?: string; onDisconnect: () => void }) {
  return (
    <Section>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div>
          <div style={{ color: COLORS.accent, fontWeight: 700, fontSize: 14 }}>● Connected to {name}</div>
          {detail && <div style={{ fontSize: 12, color: COLORS.textDim, marginTop: 2 }}>{detail}</div>}
        </div>
        <Button onClick={() => onDisconnect()}>Disconnect</Button>
      </div>
    </Section>
  );
}

function StreamAndRecord({ status, streamMs, recordMs, controls }: {
  status: { streaming: boolean; recording: boolean };
  streamMs?: number; // left out when the program doesn't report how long it's been
  recordMs?: number;
  controls: Record<'startStream' | 'stopStream' | 'startRecord' | 'stopRecord', () => Promise<Result>>;
}) {
  return (
    <Section title="Stream & Record">
      <div style={{ display: 'flex', gap: 12 }}>
        <OutputCard
          active={status.streaming} sinceMs={streamMs} labels={['Streaming', 'Not streaming']}
          icon={(color) => <Radio size={16} color={color} />}
          start={controls.startStream} stop={controls.stopStream}
        />
        <OutputCard
          active={status.recording} sinceMs={recordMs} labels={['Recording', 'Not recording']}
          icon={(color) => <Circle size={16} color={color} fill={status.recording ? color : 'none'} />}
          start={controls.startRecord} stop={controls.stopRecord}
        />
      </div>
    </Section>
  );
}

function OutputCard({ active, sinceMs, labels, icon, start, stop }: {
  active: boolean;
  sinceMs?: number;
  labels: [on: string, off: string];
  icon: (color: string) => ReactNode;
  start: () => Promise<Result>;
  stop: () => Promise<Result>;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const toggle = async () => {
    setBusy(true);
    await succeeded(active ? stop() : start(), setError);
    setBusy(false);
  };
  return (
    <div style={{ flex: 1 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '10px 14px', borderRadius: 10, background: active ? 'rgba(239,68,68,0.12)' : COLORS.panel, border: `1px solid ${active ? '#ef4444' : COLORS.border}` }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          {icon(active ? '#ef4444' : COLORS.textDim)}
          <div>
            <div style={{ fontSize: 13, fontWeight: 600, color: active ? '#fca5a5' : COLORS.text }}>{labels[active ? 0 : 1]}</div>
            {active && sinceMs !== undefined && <Elapsed ms={sinceMs} />}
          </div>
        </div>
        <Button variant={active ? 'danger' : 'primary'} onClick={toggle} disabled={busy}>
          {active ? <Square size={13} /> : <Play size={13} />}
          {active ? 'Stop' : 'Start'}
        </Button>
      </div>
      <ErrorNote text={error} />
    </div>
  );
}

/** Counts up from the last reported duration, which is only sent on changes. */
function Elapsed({ ms }: { ms: number }) {
  const [shown, setShown] = useState(ms);
  useEffect(() => {
    const from = Date.now() - ms;
    setShown(ms);
    const timer = setInterval(() => setShown(Date.now() - from), 1000);
    return () => clearInterval(timer);
  }, [ms]);
  const total = Math.floor(shown / 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  const [h, m, s] = [Math.floor(total / 3600), Math.floor((total % 3600) / 60), total % 60];
  return <div style={{ fontSize: 11, color: COLORS.textDim }}>{h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${m}:${pad(s)}`}</div>;
}

function SceneList({ scenes, live, selected, onPick }: {
  scenes: { id: string; name: string }[];
  live: string | null;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  return (
    <Section title="Scenes" style={{ flex: 1, margin: 0 }}>
      {scenes.length === 0 && <Dim>No scenes reported yet.</Dim>}
      {scenes.map((s) => (
        <button
          key={s.id}
          onClick={() => onPick(s.id)}
          style={{
            display: 'block', width: '100%', textAlign: 'left', padding: '8px 10px', marginBottom: 4,
            borderRadius: 7, border: 'none', cursor: 'pointer', fontSize: 13,
            background: s.id === live ? COLORS.accentDim : COLORS.panel,
            color: s.id === live ? COLORS.text : COLORS.textDim,
            fontWeight: s.id === selected ? 600 : 400,
            outline: s.id === selected && s.id !== live ? `1px solid ${COLORS.border}` : 'none',
          }}
        >
          {s.id === live ? '● ' : ''}{s.name}
        </button>
      ))}
    </Section>
  );
}
