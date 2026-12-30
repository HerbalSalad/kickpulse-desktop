// src/pages/DevicesPage.tsx — renamed from LightsPage.tsx (2026-10-18,
// direct request: "lights should probably be called devices, as there are
// smart plugs and other things we could hook up (printers even)"). Every
// provider today (WLED/Hue/Govee) IS still a light, but the page/nav name
// no longer bakes that assumption in for whatever gets added next.
//
// Pure hardware management now — pairing/discovery/live on-off-color
// controls. "Presets" (Colors/Scenes/Reactions/Animations) used to live
// here as a second tab; split out onto their own sidebar pages instead
// (LightScenesPage.tsx / LightReactionsPage.tsx, 2026-10-18 direct
// request: "pull those tabs out of devices and just put them on the
// sidebar") once it became clear Scenes and Reactions are a real lifecycle
// difference, not two tabs of one thing — see electron/types.ts's own
// LightScene/LightReaction comment.
import { useEffect, useRef, useState } from 'react';
import {
  Plug, Plus, Trash2, RefreshCw, Wifi, Link2, Radar, Pencil,
} from 'lucide-react';
import {
  Page, Loading, Section, Row, TextInput, NumberInput, ColorInput, Button, IconButton, Toggle,
  EmptyState, COLORS,
} from '../components/ui';
import { errorText } from '../lib/attempt';

const api = window.kickpulseDesktop;
const BRAND_NAMES = { wled: 'WLED', govee: 'Govee', elgato: 'Elgato', magichome: 'Magic Home/LuYa' };

interface FoundLight { ip: string; name?: string; label: string; sku?: string }

// The brands found by searching the local network. They only differ in this.
interface LanBrand {
  provider: keyof typeof BRAND_NAMES;
  title: string;
  about?: string;
  ipHint?: string;
  ipExample: string;
  scan: () => Promise<FoundLight[]>;
  onProgress?: typeof api.onLightsDiscoverWledProgress;
  noneFound: string;
  add: (ip: string, found?: FoundLight) => Promise<{ ok: boolean; error?: string }>;
}
const LAN_BRANDS: LanBrand[] = [
  {
    provider: 'wled', title: 'Add a WLED Device', ipExample: '192.168.1.50',
    ipHint: "Found in your router's device list, or WLED's own AP setup page",
    scan: async () => (await api.lightsDiscoverWled()).map((d) => ({ ip: d.ip, name: d.name, label: d.name })),
    onProgress: api.onLightsDiscoverWledProgress,
    noneFound: 'No WLED devices answered. Check that they are on the same network as this computer.',
    add: (ip, found) => api.lightsAddWled(ip, found?.name),
  },
  {
    provider: 'elgato', title: 'Add an Elgato Light', ipExample: '192.168.1.55',
    about: 'Key Light, Key Light Air, or Ring Light — found on the same network, no app pairing needed.',
    ipHint: "Found in your router's device list, or the Elgato Control Center app",
    scan: async () => (await api.lightsDiscoverElgato()).map((d) => ({ ip: d.ip, name: d.name, label: d.name })),
    onProgress: api.onLightsDiscoverElgatoProgress,
    noneFound: 'No Elgato lights answered. Check that they are on the same network as this computer.',
    add: (ip, found) => api.lightsAddElgato(ip, found?.name),
  },
  {
    provider: 'govee', title: 'Add a Govee Light', ipExample: '192.168.1.60',
    about: 'Needs "LAN Control" switched on for each light in the Govee Home app first (Device Settings → LAN Control) — it\'s off by default.',
    scan: async () => {
      const outcome = await api.lightsDiscoverGovee();
      if (!outcome.ok) throw new Error(outcome.error || 'Scan failed');
      return outcome.devices.map((d) => ({ ip: d.ip, sku: d.sku, label: d.sku || 'Govee light' }));
    },
    noneFound: 'No Govee devices answered. Make sure "LAN Control" is switched on for each light in the Govee Home app — it\'s off by default.',
    add: (ip, found) => api.lightsAddGovee(ip, undefined, found?.sku),
  },
  {
    provider: 'magichome', title: 'Add a Magic Home / LuYa Light', ipExample: '192.168.1.65',
    about: 'The cheap WiFi RGB(W) strip/bulb controllers sold under the Magic Home, LuYa, and many other storefront names — same underlying hardware/protocol, no app pairing needed.',
    ipHint: "Found in your router's device list, or the Magic Home/LuYa app's device settings",
    scan: async () => (await api.lightsDiscoverMagicHome()).map((d) => ({ ip: d.ip, name: d.model, label: d.model || 'Magic Home light' })),
    noneFound: 'No Magic Home lights answered. Check that they are on the same network as this computer.',
    add: (ip, found) => api.lightsAddMagicHome(ip, found?.name),
  },
];

function AddLanLight({ brand, devices, onChanged }: { brand: LanBrand; devices: LightDeviceConfig[]; onChanged: () => Promise<void> }) {
  const [ip, setIp] = useState('');
  const [adding, setAdding] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [progress, setProgress] = useState<{ scanned: number; total: number } | null>(null);
  const [found, setFound] = useState<FoundLight[]>([]);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => brand.onProgress?.(setProgress), [brand]);

  const scan = async () => {
    setScanning(true); setError(null); setFound([]); setProgress(null);
    try {
      const lights = await brand.scan();
      setFound(lights);
      if (!lights.length) setError(brand.noneFound);
      await onChanged(); // a light that moved has its address corrected by the scan
    } catch (err) {
      setError(errorText(err, 'Scan failed'));
    } finally {
      setScanning(false); setProgress(null);
    }
  };

  const add = async (address: string, light?: FoundLight) => {
    setAdding(true); setError(null);
    try {
      const res = await brand.add(address, light);
      if (!res.ok) { setError(res.error || 'Failed to add device'); return; }
      if (light) setFound((prev) => prev.filter((d) => d.ip !== address));
      else setIp('');
      await onChanged();
    } catch (err) {
      setError(errorText(err, 'Failed to add device'));
    } finally {
      setAdding(false);
    }
  };

  return (
    <Section title={brand.title} right={<Wifi size={15} color={COLORS.textDim} />}>
      {brand.about && <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 10 }}>{brand.about}</div>}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Button onClick={scan} disabled={scanning}>
          <Radar size={13} />
          {!scanning ? 'Scan my network' : progress ? `Scanning… ${progress.scanned}/${progress.total}` : 'Scanning…'}
        </Button>
      </div>
      {found.length > 0 && (
        <div style={{ marginBottom: 12 }}>
          {found.map((d) => {
            const already = devices.some((x) => x.provider === brand.provider && x.ip === d.ip);
            return (
              <div key={d.ip} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px' }}>
                <span style={{ fontSize: 13 }}>{d.label} <span style={{ color: COLORS.textDim, fontSize: 11 }}>({d.ip})</span></span>
                <Button variant="primary" disabled={already || adding} onClick={() => add(d.ip, d)}>{already ? 'Added' : 'Add'}</Button>
              </div>
            );
          })}
        </div>
      )}
      <Row label="Or enter the local IP manually" hint={brand.ipHint}>
        <div style={{ display: 'flex', gap: 8 }}>
          <TextInput value={ip} onChange={setIp} placeholder={brand.ipExample} style={{ flex: 1 }} />
          <Button variant="primary" onClick={() => add(ip.trim())} disabled={adding || !ip.trim()}><Plus size={13} />{adding ? 'Checking…' : 'Add'}</Button>
        </div>
      </Row>
      {error && <div style={{ color: '#f87171', fontSize: 12, marginTop: 6 }}>{error}</div>}
    </Section>
  );
}

export default function DevicesPage() {
  const [devices, setDevices] = useState<LightDeviceConfig[]>([]);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api.lightsListDevices().then(setDevices).catch(() => {}).finally(() => setLoading(false));
  }, []);

  if (loading) return <Loading />;

  return (
    <Page
      title="Devices"
      icon={<Plug size={22} color={COLORS.accent} />}
      subtitle="Add your smart lights here, then use them in Light Scenes and Light Reactions."
    >
      <MyDevicesTab devices={devices} onDevicesChange={setDevices} />
    </Page>
  );
}

function MyDevicesTab({ devices, onDevicesChange }: { devices: LightDeviceConfig[]; onDevicesChange: (d: LightDeviceConfig[]) => void }) {
  const [states, setStates] = useState<Record<string, LightState>>({});
  const [refreshing, setRefreshing] = useState(false);
  const [searching, setSearching] = useState(false);
  const [controlError, setControlError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const [hueStep, setHueStep] = useState<'idle' | 'discovering' | 'pairing' | 'pick-lights'>('idle');
  const [discoveredBridges, setDiscoveredBridges] = useState<DiscoveredBridge[]>([]);
  const [manualBridgeIp, setManualBridgeIp] = useState('');
  const [hueError, setHueError] = useState<string | null>(null);
  const [pairedBridges, setPairedBridges] = useState<HueBridgeConfig[]>([]);
  const [bridgeLights, setBridgeLights] = useState<Record<string, HueLightInfo[]>>({});

  const refreshStates = async () => {
    setRefreshing(true);
    try {
      const live = await api.lightsListLiveStates();
      setStates(Object.fromEntries(live.map((s) => [s.id, s])));
      return live;
    } catch (err) {
      setControlError(errorText(err, "Couldn't check your devices"));
    } finally {
      setRefreshing(false);
    }
  };

  const loadAll = async () => {
    const [d, bridges] = await Promise.all([
      api.lightsListDevices(),
      api.lightsListPairedHueBridges(),
    ]);
    onDevicesChange(d);
    setPairedBridges(bridges);
    await refreshStates();
  };

  // Checks every light, then looks for any that didn't answer: the router may
  // have given it a new address.
  const refreshAndFind = async () => {
    const live = await refreshStates();
    if (!live?.some((s) => !s.reachable)) return;
    setSearching(true);
    try {
      if (await api.lightsFindMoved()) await loadAll();
    } catch { /* they stay marked as not responding */ } finally {
      setSearching(false);
    }
  };
  useEffect(() => { refreshAndFind(); }, []);
  // Stops asking the bridge once this page is closed.
  useEffect(() => () => cancelPairingRef.current?.(), []);

  const startHueDiscovery = async () => {
    setHueStep('discovering'); setHueError(null);
    try {
      const found = await api.lightsDiscoverHueBridges();
      setDiscoveredBridges(found);
      if (found.length === 0) setHueError("No bridge found. You can type its IP address below — it's in the Hue app under Settings → Bridge.");
    } catch (err) {
      setHueError(errorText(err, 'Search failed'));
    } finally {
      setHueStep('idle');
    }
  };

  // Set while pairing is polling the bridge; calling it stops the polling.
  const cancelPairingRef = useRef<(() => void) | null>(null);

  const startPairing = (ip: string) => {
    cancelPairingRef.current?.();
    setHueStep('pairing'); setHueError(null);
    let cancelled = false;
    cancelPairingRef.current = () => { cancelled = true; };
    const tryOnce = async () => {
      if (cancelled) return;
      let res: Awaited<ReturnType<typeof api.lightsPairHueBridge>>;
      try {
        res = await api.lightsPairHueBridge(ip);
      } catch (err) {
        if (!cancelled) { setHueError(errorText(err, 'Pairing failed')); setHueStep('idle'); }
        return;
      }
      // Cancel can land just as the button is pressed. The bridge is paired
      // by then, so show it.
      if (cancelled) { if (res.ok) await loadAll(); return; }
      if (res.ok) { setHueStep('idle'); await loadAll(); return; }
      if (!res.needsButtonPress) { setHueError(res.error); setHueStep('idle'); return; }
      setTimeout(tryOnce, 1500);
    };
    tryOnce();
  };
  const cancelPairing = () => { cancelPairingRef.current?.(); setHueStep('idle'); };

  const loadBridgeLights = async (bridgeIp: string) => {
    const res = await api.lightsListHueBridgeLights(bridgeIp);
    if (res.ok) setBridgeLights((prev) => ({ ...prev, [bridgeIp]: res.lights }));
    else setHueError(res.error || 'Failed to load lights');
  };

  const addHueLight = async (bridgeIp: string, light: HueLightInfo) => {
    const res = await api.lightsAddHueLight(bridgeIp, light.id, light.name);
    if (!res.ok) { setHueError(res.error || 'Failed to add that light'); return; }
    await loadAll();
  };

  const removeDeviceById = async (id: string) => { await api.lightsRemoveDevice(id); await loadAll(); };

  const setLight = (id: string, patch: { on?: boolean; brightness?: number; color?: string }) => {
    setStates((prev) => (prev[id] ? { ...prev, [id]: { ...prev[id], ...patch } } : prev));
    // A half-typed color code; wait for the rest.
    if (patch.color !== undefined && !/^[0-9a-f]{6}$/i.test(patch.color)) return;
    setControlError(null);
    api.lightsSetState(id, patch)
      .then((res) => { if (!res.ok) { setControlError(res.error || "That light didn't respond"); refreshStates(); } })
      .catch((err) => setControlError(errorText(err)));
  };

  const saveName = async () => {
    if (!renaming) return;
    const { id, name } = renaming;
    setRenaming(null);
    if (!name.trim() || devices.find((d) => d.id === id)?.name === name.trim()) return;
    await api.lightsRenameDevice(id, name.trim());
    await loadAll();
  };

  return (
    <>
      <div style={{ display: 'flex', justifyContent: 'flex-end', marginBottom: 8 }}>
        <Button onClick={refreshAndFind} disabled={refreshing || searching}><RefreshCw size={14} />{refreshing ? 'Refreshing…' : searching ? 'Looking for missing lights…' : 'Refresh'}</Button>
      </div>
      <Section title="Your Devices">
        {controlError && <div style={{ color: '#f87171', fontSize: 12, marginBottom: 10 }}>{controlError}</div>}
        {devices.length === 0 ? (
          <EmptyState title="No devices added yet" body="Scan for WLED, Elgato, Govee or Magic Home lights below, or pair a Philips Hue bridge." />
        ) : (
          devices.map((d) => {
            const s = states[d.id];
            const where = d.ip ?? 'looking for its new address';
            return (
              <div key={d.id} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: '10px 8px', borderBottom: `1px solid ${COLORS.border}` }}>
                <div style={{ width: 8, height: 8, borderRadius: '50%', background: s?.reachable ? COLORS.success : COLORS.textFaint, flexShrink: 0 }} title={s?.reachable ? 'Reachable' : 'Unreachable'} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  {renaming?.id === d.id ? (
                    <input autoFocus value={renaming.name}
                      onChange={(e) => setRenaming({ id: d.id, name: e.target.value })}
                      onBlur={saveName}
                      onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') setRenaming(null); }}
                      style={{ fontSize: 13, fontWeight: 600, width: '100%', boxSizing: 'border-box', background: '#0e0e14', color: COLORS.text, border: `1px solid ${COLORS.border}`, borderRadius: 6, padding: '3px 6px' }} />
                  ) : (
                    <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{d.name}</div>
                  )}
                  <div style={{ fontSize: 11, color: COLORS.textDim }}>
                    {d.provider === 'hue' ? 'Philips Hue' : `${BRAND_NAMES[d.provider]} · ${where}`}
                    {s && !s.reachable && ' · not responding'}
                    {s?.stateUnknown && " · doesn't report its state, so these controls may not match it"}
                  </div>
                </div>
                {s?.reachable && (
                  <>
                    <Toggle checked={s.on} onChange={(v) => setLight(d.id, { on: v })} />
                    {/* Elgato lights are white only. */}
                    {d.provider !== 'elgato' && <ColorInput value={s.color} onChange={(v) => setLight(d.id, { color: v, on: true })} bare />}
                    <NumberInput value={s.brightness} onChange={(v) => setLight(d.id, { brightness: v })} min={0} max={100} />
                  </>
                )}
                <IconButton title="Rename" onClick={() => setRenaming({ id: d.id, name: d.name })}><Pencil size={13} /></IconButton>
                <IconButton title="Remove" danger onClick={() => removeDeviceById(d.id)}><Trash2 size={13} /></IconButton>
              </div>
            );
          })
        )}
      </Section>

      {LAN_BRANDS.map((brand) => <AddLanLight key={brand.provider} brand={brand} devices={devices} onChanged={loadAll} />)}

      <Section title="Add a Philips Hue Bridge" right={<Link2 size={15} color={COLORS.textDim} />}>
        {hueStep === 'discovering' && <div style={{ fontSize: 13, color: COLORS.textDim }}>Looking for bridges…</div>}
        {hueStep === 'idle' && (
          <>
            <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
              <Button onClick={startHueDiscovery}><RefreshCw size={13} />Find bridges on my network</Button>
            </div>
            {discoveredBridges.length > 0 && (
              <div style={{ marginBottom: 10 }}>
                {discoveredBridges.map((b) => (
                  <div key={b.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 8px' }}>
                    <span style={{ fontSize: 13 }}>{b.ip}</span>
                    <Button variant="primary" onClick={() => startPairing(b.ip)}>Pair</Button>
                  </div>
                ))}
              </div>
            )}
            <Row label="Or enter the bridge IP manually">
              <div style={{ display: 'flex', gap: 8 }}>
                <TextInput value={manualBridgeIp} onChange={setManualBridgeIp} placeholder="192.168.1.20" style={{ flex: 1 }} />
                <Button variant="primary" onClick={() => startPairing(manualBridgeIp.trim())} disabled={!manualBridgeIp.trim()}>Pair</Button>
              </div>
            </Row>
            {hueError && <div style={{ color: '#f87171', fontSize: 12, marginTop: 6 }}>{hueError}</div>}
          </>
        )}
        {hueStep === 'pairing' && (
          <div style={{ textAlign: 'center', padding: 16 }}>
            <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>Press the link button on your Hue bridge</div>
            <div style={{ fontSize: 12, color: COLORS.textDim, marginBottom: 14 }}>Waiting for a press — this checks every couple seconds, no rush.</div>
            <Button onClick={cancelPairing}>Cancel</Button>
          </div>
        )}
        {pairedBridges.length > 0 && (
          <div style={{ marginTop: 14 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.textDim, textTransform: 'uppercase', letterSpacing: 0.4, marginBottom: 8 }}>Paired bridges</div>
            {pairedBridges.map((b) => (
              <div key={b.bridgeIp} style={{ marginBottom: 10 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <span style={{ fontSize: 13, color: COLORS.text }}>{b.bridgeIp}</span>
                  <Button onClick={() => loadBridgeLights(b.bridgeIp)}>Browse lights</Button>
                </div>
                {bridgeLights[b.bridgeIp] && (
                  <div style={{ marginTop: 6, paddingLeft: 10 }}>
                    {bridgeLights[b.bridgeIp].length === 0 && <div style={{ fontSize: 12, color: COLORS.textFaint }}>No lights found on this bridge.</div>}
                    {bridgeLights[b.bridgeIp].map((l) => {
                      const already = devices.some((d) => d.provider === 'hue' && d.bridgeIp === b.bridgeIp && d.hueLightId === l.id);
                      return (
                        <div key={l.id} style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 0' }}>
                          <span style={{ fontSize: 12, color: COLORS.textDim }}>{l.name}</span>
                          <Button disabled={already} onClick={() => addHueLight(b.bridgeIp, l)}>{already ? 'Added' : 'Add'}</Button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            ))}
          </div>
        )}
      </Section>
    </>
  );
}
