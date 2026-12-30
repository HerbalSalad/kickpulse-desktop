// electron/lights.test.ts — the light drivers and everything above them,
// run against small fake devices that speak each provider's real protocol on
// 127.0.0.1. No real hardware is contacted.
import http from 'node:http';
import net from 'node:net';
import dgram from 'node:dgram';
import { afterAll, afterEach, beforeAll, beforeEach, expect, test, vi } from 'vitest';

const h = vi.hoisted(() => ({ cfg: {} as any, lan: [] as string[], sweeps: 0, goveeScan: [] as any[], magicScan: [] as any[] }));
vi.mock('./store', () => ({
  loadConfig: () => structuredClone(h.cfg),
  saveConfig: (partial: any) => Object.assign(h.cfg, structuredClone(partial)),
}));
vi.mock('./overlay-window', () => ({ getOverlayWindow: () => null }));
// Nothing here may reach the real network: "the LAN" is the h.lan list.
vi.mock('./lights/net-scan', async (original) => ({
  ...(await original<typeof import('./lights/net-scan')>()),
  sweepLan: async (probe: (ip: string) => Promise<unknown>) => { h.sweeps++; return (await Promise.all(h.lan.map(probe))).filter(Boolean); },
}));
vi.mock('./lights/govee', async (original) => ({ ...(await original<typeof import('./lights/govee')>()), discoverGoveeDevices: async () => ({ ok: true, devices: h.goveeScan }) }));
vi.mock('./lights/magichome', async (original) => ({ ...(await original<typeof import('./lights/magichome')>()), discoverMagicHomeDevices: async () => h.magicScan }));

import * as lights from './lights-manager';
import * as reactions from './light-reactions';
import * as scenes from './light-scenes';
import { applySightings } from './light-addresses';
import { lanAddresses } from './lights/net-scan';

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
const until = (check: () => void) => vi.waitFor(check, { timeout: 3000, interval: 15 });

// ── Fake devices ──
const wled = { state: {} as any, posts: [] as any[] };
const bridge = { key: 'GOOD', nextKey: 'GOOD', state: {} as any, puts: [] as any[] };
const magic = { on: true, rgb: [0, 0, 0], frames: 0 };
const govee = { on: 1, brightness: 40, color: { r: 0, g: 0, b: 255 }, kelvin: 0, answers: true };
const elgato = { on: 1, brightness: 60 };
let wledIp = '', hueIp = '';
const closers: (() => void)[] = [];

function jsonServer(port: number, handler: (method: string, url: string, body: any) => any): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => { data += c; });
      req.on('end', () => res.setHeader('Content-Type', 'application/json').end(JSON.stringify(handler(req.method!, req.url!, data ? JSON.parse(data) : null))));
    });
    srv.on('error', reject);
    srv.listen(port, '127.0.0.1', () => resolve((srv.address() as net.AddressInfo).port));
    closers.push(() => { srv.closeAllConnections(); srv.close(); });
  });
}

beforeAll(async () => {
  wledIp = `127.0.0.1:${await jsonServer(0, (method, url, body) => {
    if (url === '/json/info') return { brand: 'WLED', name: 'Strip', mac: 'aabbcc' };
    if (method === 'POST') {
      wled.posts.push(body);
      for (const key of ['on', 'bri']) if (body[key] !== undefined) wled.state[key] = body[key];
      const segs = Array.isArray(body.seg) ? body.seg : body.seg ? wled.state.seg.map((s: any) => ({ id: s.id, ...body.seg })) : [];
      for (const s of segs) Object.assign(wled.state.seg.find((x: any) => x.id === s.id), s);
      return { success: true };
    }
    return wled.state;
  })}`;

  hueIp = `127.0.0.1:${await jsonServer(0, (method, url, body) => {
    if (url === '/api') return [{ success: { username: bridge.nextKey } }];
    if (url === '/api/0/config') return { bridgeid: '001788FFFE1234' };
    const [, , key] = url.split('/');
    if (key !== bridge.key) return [{ error: { type: 1, address: '/', description: 'unauthorized user' } }];
    if (method !== 'PUT') return { 7: { name: 'Lamp', state: bridge.state } };
    bridge.puts.push(body);
    return Object.entries(body).map(([field, value]) => {
      const on = body.on ?? bridge.state.on;
      if (!on && field !== 'on') return { error: { type: 201, description: 'parameter, not modifiable. Device is set to off.' } };
      bridge.state[field] = value;
      if (field === 'hue' || field === 'sat') bridge.state.colormode = 'hs';
      if (field === 'ct') bridge.state.colormode = 'ct';
      return { success: { [field]: value } };
    });
  })}`;

  await jsonServer(9123, (method, _url, body) => {
    if (method === 'PUT') Object.assign(elgato, body.lights[0]);
    return { numberOfLights: 1, lights: [elgato] };
  });

  const magicServer = net.createServer((sock) => {
    sock.on('error', () => {});
    sock.on('data', (d) => {
      if (d[0] === 0x81) {
        sock.write(Buffer.from([0x81, 0x33, magic.on ? 0x23 : 0x24, 0x61, 0, 0, ...magic.rgb, 0, 0, 0, 0, 0]));
      } else if (d[0] === 0x71) magic.on = d[1] === 0x23;
      else if (d[0] === 0x31) { magic.rgb = [d[1], d[2], d[3]]; magic.frames++; }
    });
  });
  await new Promise<void>((r) => magicServer.listen(5577, '127.0.0.1', r));
  closers.push(() => magicServer.close());

  const goveeSocket = dgram.createSocket('udp4');
  goveeSocket.on('message', (raw) => {
    const { cmd, data } = JSON.parse(raw.toString()).msg;
    if (cmd === 'turn') govee.on = data.value;
    if (cmd === 'brightness') govee.brightness = data.value;
    if (cmd === 'colorwc') { govee.color = data.color; govee.kelvin = data.colorTemInKelvin; }
    if (cmd === 'devStatus' && govee.answers) {
      const reply = { msg: { cmd, data: { onOff: govee.on, brightness: govee.brightness, color: govee.color, colorTemInKelvin: govee.kelvin } } };
      goveeSocket.send(JSON.stringify(reply), 4002, '127.0.0.1');
    }
  });
  await new Promise<void>((r) => goveeSocket.bind(4003, '127.0.0.1', r));
  closers.push(() => goveeSocket.close());
});
afterAll(() => closers.forEach((close) => close()));

let run = 0;
let ids: Record<string, string>;
beforeEach(() => {
  run++;
  Object.assign(h, { lan: [], sweeps: 0, goveeScan: [], magicScan: [] });
  ids = Object.fromEntries(['wled', 'hue', 'magichome', 'govee', 'elgato'].map((p) => [p, `${p}-${run}`]));
  wled.state = { on: true, bri: 128, seg: [{ id: 0, fx: 9, sx: 77, pal: 6, col: [[1, 2, 3]] }, { id: 1, fx: 0, col: [[0, 0, 255]] }] };
  wled.posts = [];
  Object.assign(bridge, { key: 'GOOD', nextKey: 'GOOD', puts: [], state: { on: true, bri: 200, hue: 8000, sat: 140, ct: 366, colormode: 'ct', reachable: true } });
  Object.assign(magic, { on: true, rgb: [0, 128, 0], frames: 0 });
  Object.assign(govee, { on: 1, brightness: 40, color: { r: 0, g: 0, b: 255 }, kelvin: 0, answers: true });
  Object.assign(elgato, { on: 1, brightness: 60 });
  h.cfg = {
    hueBridges: [{ bridgeIp: hueIp, username: 'GOOD' }],
    lightDevices: [
      { id: ids.wled, provider: 'wled', name: 'Strip', ip: wledIp },
      { id: ids.hue, provider: 'hue', name: 'Lamp', bridgeIp: hueIp, hueLightId: '7' },
      { id: ids.magichome, provider: 'magichome', name: 'Magic', ip: '127.0.0.1' },
      { id: ids.govee, provider: 'govee', name: 'Govee', ip: '127.0.0.1' },
      { id: ids.elgato, provider: 'elgato', name: 'Key', ip: '127.0.0.1' },
    ],
    lightScenes: [], activeLightSceneId: null, lightReactions: [],
  };
});

// Let the slowest fake (Magic Home, 150ms per command) finish before the next
// test resets it.
afterEach(() => wait(350));

const red = { on: true, brightness: 100, color: 'ff0000' };
const step = (color: string, durationMs: number) => ({ durationMs, targets: { all: { on: true, brightness: 100, color } } });

test('a flash reaches every provider, then puts back exactly what was there', async () => {
  const before = structuredClone(wled.state);
  await lights.setDeviceStateMomentary('all', red, { holdMs: 1200 });
  expect(wled.state.seg.map((s: any) => [s.fx, s.col[0]])).toEqual([[0, [255, 0, 0]], [0, [255, 0, 0]]]);
  expect(bridge.state.colormode).toBe('hs');
  expect(magic.rgb).toEqual([255, 0, 0]);
  expect(govee.color).toEqual({ r: 255, g: 0, b: 0 });
  expect(elgato.brightness).toBe(100);
  await until(() => {
    expect(wled.state).toEqual(before); // effect, speed, palette and both segments
    expect(bridge.state).toMatchObject({ on: true, bri: 200, colormode: 'ct', ct: 366 });
    expect(magic.rgb).toEqual([0, 128, 0]);
    expect(govee).toMatchObject({ on: 1, brightness: 40, color: { r: 0, g: 0, b: 255 } });
    expect(elgato).toMatchObject({ on: 1, brightness: 60 });
  });
});

test('lights that were off go back to off', async () => {
  wled.state.on = false; bridge.state.on = false; magic.on = false; govee.on = 0; elgato.on = 0;
  await lights.setDeviceStateMomentary('all', red, { holdMs: 1000 });
  expect([wled.state.on, bridge.state.on, magic.on, govee.on, elgato.on]).toEqual([true, true, true, 1, 1]);
  await until(() => expect([wled.state.on, bridge.state.on, magic.on, govee.on, elgato.on]).toEqual([false, false, false, 0, 0]));
});

test('overlapping flashes return to the original, not to each other', async () => {
  await lights.setDeviceStateMomentary(ids.wled, red, { holdMs: 250 });
  await lights.setDeviceStateMomentary(ids.wled, { ...red, color: '00ff00' }, { holdMs: 600 });
  await wait(350);
  expect(wled.state.seg[0].col[0]).toEqual([0, 255, 0]); // first ended, second still showing
  await until(() => expect(wled.state.seg[0]).toMatchObject({ fx: 9, col: [[1, 2, 3]] }));
});

test('a change made during a flash is what the light goes back to', async () => {
  await lights.setDeviceStateMomentary(ids.wled, red, { holdMs: 200 });
  await lights.setDeviceState(ids.wled, { color: '0000ff' });
  await wait(400);
  expect(wled.state.seg[0].col[0]).toEqual([0, 0, 255]);
});

test('a held flash waits for revertHold', async () => {
  await lights.setDeviceStateMomentary(ids.wled, red, { holdMs: 50, holdId: 'x' });
  await wait(150);
  expect(wled.state.seg[0].col[0]).toEqual([255, 0, 0]);
  lights.revertHold('x');
  await until(() => expect(wled.state.seg[0].fx).toBe(9));
});

test('a one-step reaction holds for its duration, then goes back with no Scene set', async () => {
  h.cfg.lightReactions = [{ id: 'r', name: 'r', playMode: 'once', steps: [step('ff0000', 400)] }];
  expect(reactions.fireReaction('r').ok).toBe(true);
  await wait(250);
  expect(wled.state.seg[0].col[0]).toEqual([255, 0, 0]);
  expect(reactions.listRunningReactionIds()).toEqual(['r']);
  await until(() => expect(wled.state.seg[0].fx).toBe(9));
  expect(reactions.listRunningReactionIds()).toEqual([]);
});

test('a one-step loop does not flood the light, and stops straight away', async () => {
  h.cfg.lightReactions = [{ id: 'r', name: 'r', playMode: 'loop', steps: [step('ff0000', 60_000)] }];
  reactions.fireReaction('r');
  await wait(400);
  expect(wled.posts.length).toBe(1);
  reactions.stopReaction('r');
  await until(() => expect(wled.state.seg[0].fx).toBe(9));
});

test('a timed reaction ends on time even mid-step', async () => {
  h.cfg.lightReactions = [{ id: 'r', name: 'r', playMode: 'timed', durationSeconds: 1, steps: [step('ff0000', 30_000), step('0000ff', 30_000)] }];
  reactions.fireReaction('r');
  await wait(1250);
  expect(reactions.listRunningReactionIds()).toEqual([]);
});

test('reactions return to the active Scene, once the last one has ended', async () => {
  h.cfg.lightScenes = [{ id: 's', name: 's', targets: { all: { on: true, brightness: 50, color: '00ffff' } } }];
  await scenes.setActiveScene('s');
  h.cfg.lightReactions = [
    { id: 'long', name: 'a', playMode: 'once', steps: [step('ff0000', 700)] },
    { id: 'short', name: 'b', playMode: 'once', steps: [step('00ff00', 200)] },
  ];
  reactions.fireReaction('long');
  reactions.fireReaction('short');
  await wait(450);
  expect(wled.state.seg[0].col[0]).toEqual([255, 0, 0]);
  await until(() => {
    expect(wled.state.seg[0].col[0]).toEqual([0, 255, 255]);
    expect(wled.state.bri).toBe(127); // 50%
  });
});

test('brightness 0 turns a light off and raising it turns it back on, keeping its color', async () => {
  await lights.setDeviceState(ids.magichome, { brightness: 0 });
  expect(magic.on).toBe(false);
  await lights.setDeviceState(ids.magichome, { brightness: 100 });
  expect(magic.on).toBe(true);
  expect(magic.rgb).toEqual([0, 255, 0]);
});

test('Govee: real state is read back, and no answer is reported as unknown', async () => {
  const read = async () => (await lights.listLiveStates()).find((s) => s.provider === 'govee');
  expect(await read()).toMatchObject({ reachable: true, on: true, brightness: 40, color: '0000ff' });
  govee.answers = false;
  expect(await read()).toMatchObject({ reachable: true, stateUnknown: true });
});

test('Hue: an expired pairing is an error, and pairing again replaces the old key', async () => {
  Object.assign(bridge, { key: 'NEW', nextKey: 'NEW' });
  await expect(lights.listHueBridgeLights(hueIp)).rejects.toThrow(/pair it again/);
  await expect(lights.setDeviceState(ids.hue, { on: true })).rejects.toThrow(/pair it again/);
  expect((await lights.pairHueBridge(hueIp)).ok).toBe(true);
  expect(h.cfg.hueBridges).toEqual([{ bridgeIp: hueIp, username: 'NEW', bridgeId: '001788FFFE1234' }]);
  await lights.setDeviceState(ids.hue, { brightness: 100 });
  expect(bridge.state.bri).toBe(254);
});

test('one offline light is reported but never holds up the others', async () => {
  h.cfg.lightDevices.push({ id: `dead-${run}`, provider: 'wled', name: 'Dead', ip: '127.0.0.1:9' });
  await expect(lights.setDeviceState('all', red)).rejects.toThrow(/^Dead: /);
  expect(wled.state.seg[0].col[0]).toEqual([255, 0, 0]);
});

test('devices can be added by pasting a full address', async () => {
  h.cfg.lightDevices = [];
  expect(await lights.addWledDevice(` http://${wledIp}/ `)).toMatchObject({ ok: true, device: { ip: wledIp, name: 'Strip' } });
});

test('network scans skip virtual adapters and link-local addresses', () => {
  const nic = (address: string) => [{ address, family: 'IPv4', internal: false }] as any;
  expect(lanAddresses({ 'vEthernet (WSL)': nic('172.20.0.1'), Ethernet: nic('169.254.1.1'), 'Wi-Fi': nic('192.168.0.5') })).toEqual(['192.168.0.5']);
  expect(lanAddresses({ 'vEthernet (WSL)': nic('172.20.0.1') })).toEqual(['172.20.0.1']);
});

// ── Lights whose address changes ──
const saved = (provider: string) => h.cfg.lightDevices.find((d: any) => d.provider === provider);
const GONE = '127.0.0.1:9'; // nothing listens there

test('permanent ids are learned from lights that answer, without searching the network', async () => {
  h.goveeScan = [{ ip: '127.0.0.1', deviceId: 'G1' }];
  h.magicScan = [{ ip: '127.0.0.1', id: 'M1', model: 'x' }];
  h.cfg.lightDevices = h.cfg.lightDevices.filter((d: any) => d.provider !== 'elgato');
  expect(await lights.findMovedLights()).toBe(0);
  expect([saved('wled').hardwareId, saved('govee').hardwareId, saved('magichome').hardwareId, h.cfg.hueBridges[0].bridgeId]).toEqual(['aabbcc', 'G1', 'M1', '001788FFFE1234']);
  expect(h.sweeps).toBe(0);
});

test('a light that moved is found by its id, controllable again, and set to the active Scene', async () => {
  Object.assign(saved('wled'), { hardwareId: 'AABBCC', ip: GONE });
  h.cfg.lightDevices = [saved('wled')];
  h.cfg.lightScenes = [{ id: 's', name: 's', targets: { all: { on: true, brightness: 100, color: '00ff00' } } }];
  h.cfg.activeLightSceneId = 's';
  await expect(lights.setDeviceState(ids.wled, { brightness: 10 })).rejects.toThrow();
  h.lan = [GONE, wledIp];
  expect(await lights.findMovedLights()).toBe(1);
  expect(saved('wled').ip).toBe(wledIp);
  expect(wled.state.seg[0].col[0]).toEqual([0, 255, 0]);
  await lights.setDeviceState(ids.wled, { color: '0000ff' });
  expect(wled.state.seg[0].col[0]).toEqual([0, 0, 255]);
});

test('a Hue bridge that moved brings its lights and its pairing along', async () => {
  h.cfg.hueBridges = [{ bridgeIp: GONE, username: 'GOOD', bridgeId: '001788fffe1234' }];
  h.cfg.lightDevices = [{ ...saved('hue'), bridgeIp: GONE }];
  h.lan = [hueIp];
  expect(await lights.findMovedLights()).toBe(1);
  expect(h.cfg.hueBridges).toEqual([{ bridgeIp: hueIp, username: 'GOOD', bridgeId: '001788fffe1234' }]);
  await lights.setDeviceState(ids.hue, { brightness: 100 });
  expect(bridge.state.bri).toBe(254);
});

test('two lights that swapped addresses are both corrected', () => {
  h.cfg.lightDevices = [{ id: 'a', provider: 'govee', name: 'A', ip: '1', hardwareId: 'A' }, { id: 'b', provider: 'govee', name: 'B', ip: '2', hardwareId: 'B' }];
  expect(applySightings('govee', [{ ip: '2', id: 'A' }, { ip: '1', id: 'B' }])).toEqual(['a', 'b']);
  expect(h.cfg.lightDevices.map((d: any) => d.ip)).toEqual(['2', '1']);
});

test("a different light at the old address never gets the missing one's commands", async () => {
  Object.assign(saved('wled'), { hardwareId: 'other-light' });
  h.cfg.lightDevices = [saved('wled')];
  expect(await lights.findMovedLights()).toBe(0);
  await expect(lights.setDeviceState(ids.wled, red)).rejects.toThrow(/isn't on your network/);
  expect(wled.posts).toEqual([]);
  expect((await lights.listLiveStates())[0].reachable).toBe(false);
  // …and it recovers once the right one is seen again.
  expect(applySightings('wled', [{ ip: '192.168.1.9', id: 'other-light' }])).toEqual([ids.wled]);
  expect(saved('wled').ip).toBe('192.168.1.9');
});

test('a light that is simply switched off keeps its address', async () => {
  Object.assign(saved('wled'), { hardwareId: 'aabbcc', ip: GONE });
  h.cfg.lightDevices = [saved('wled')];
  expect(await lights.findMovedLights()).toBe(0);
  expect(saved('wled').ip).toBe(GONE);
});
