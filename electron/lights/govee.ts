// electron/lights/govee.ts — Govee's own real, documented LAN Control API
// (https://app-h5.govee.com/user-manual/wlan-guide — Govee's own domain;
// also cross-checked against homebridge-govee's real connection/lan.js
// source and several independent LAN-API implementations before building
// this, same "verify, don't guess" discipline the WLED/Hue modules already
// follow). Local-only, no cloud account — same reason WLED/Hue were picked
// as the first two providers — but needs ONE real prerequisite Hue/WLED
// don't: LAN Control has to be switched ON per-device inside the Govee
// Home app first (off by default); a device with it off simply never
// answers the scan at all, which isn't distinguishable from "no Govee
// lights on this network" from here. Surfaced directly in the UI rather
// than left as a silent dead end.
//
// Protocol (plain JSON over UDP, confirmed from the sources above):
//   - Discovery: send {msg:{cmd:'scan',data:{account_topic:'reserve'}}} as
//     a UDP multicast to 239.255.255.250:4001; devices reply via UNICAST
//     (not multicast) back to whichever port the sender is bound to — this
//     app binds 4002, Govee's own documented reply port.
//   - Control: UDP unicast straight to the device's own IP, port 4003.
//     turn: {msg:{cmd:'turn',data:{value:1|0}}}
//     brightness: {msg:{cmd:'brightness',data:{value:1-100}}}
//     colorwc: {msg:{cmd:'colorwc',data:{color:{r,g,b},colorTemInKelvin:0}}}
//     (colorTemInKelvin stays 0 here — this app only ever sets plain RGB,
//     never a white-balance temperature; Govee's own guide documents 0 as
//     "use the RGB color, not a kelvin value." The one exception is putting
//     a light BACK to a white temperature it was already showing.)
//   - State: {msg:{cmd:'devStatus',data:{}}} to the same port 4003; the reply
//     arrives on 4002 with data {onOff, brightness, color, colorTemInKelvin}.
//
// NOT independently verified against real Govee hardware this session (no
// device available) — built directly from the real protocol sources above,
// same category of disclosed, not-yet-hardware-tested work as the original
// Hue module's own header.

import dgram from 'node:dgram';
import { hexToRgb, rgbToHex } from './color';
import { lanAddresses } from './net-scan';

const DISCOVERY_PORT = 4001;
const LISTEN_PORT = 4002;
const CONTROL_PORT = 4003;
const MULTICAST_ADDR = '239.255.255.250';

export interface GoveeDiscoveryResult {
  ip: string;
  deviceId?: string;
  sku?: string;
}

export interface GoveeDiscoveryOutcome {
  ok: boolean;
  devices: GoveeDiscoveryResult[];
  error?: string;
}

// ── Port 4002 ── every Govee reply (scan AND devStatus) goes to this one
// fixed port on the PC, never to whichever port the request came from. So
// there's one shared listener, open only while something is waiting on it.
type ReplyHandler = (msg: any, fromIp: string) => void;
const replyHandlers = new Set<ReplyHandler>();
let listener: { socket: dgram.Socket; ready: Promise<void> } | null = null;

function openListener(): Promise<dgram.Socket> {
  if (!listener) {
    const socket = dgram.createSocket({ type: 'udp4', reuseAddr: true });
    const ready = new Promise<void>((resolve, reject) => {
      socket.once('error', reject);
      socket.bind(LISTEN_PORT, () => { socket.off('error', reject); resolve(); });
    });
    listener = { socket, ready };
    socket.on('error', () => { if (listener?.socket === socket) listener = null; try { socket.close(); } catch { /* already gone */ } });
    socket.on('message', (data, rinfo) => {
      let parsed: any;
      try { parsed = JSON.parse(data.toString()); } catch { return; } // not a Govee reply
      for (const handler of [...replyHandlers]) handler(parsed?.msg, rinfo.address);
    });
  }
  const { socket, ready } = listener;
  return ready.then(() => socket);
}

function stopListening(handler: ReplyHandler): void {
  replyHandlers.delete(handler);
  if (replyHandlers.size || !listener) return;
  const { socket } = listener;
  listener = null;
  try { socket.close(); } catch { /* already gone */ }
}

// Scans for 3s — Govee devices reply almost immediately once they see the
// scan packet, so this is mostly margin for a slower Wi-Fi network, not a
// real expected wait. Resolves with whatever was found even on a genuine
// socket error (e.g. a firewall rule actively rejecting the bind/send) so
// the caller always gets a real, if possibly empty, result rather than a
// rejected promise interrupting the UI's own flow.
export async function discoverGoveeDevices(timeoutMs = 3000): Promise<GoveeDiscoveryOutcome> {
  const found = new Map<string, GoveeDiscoveryResult>();
  const onReply: ReplyHandler = (msg) => {
    const data = msg?.data;
    if (msg?.cmd === 'scan' && data?.ip) {
      found.set(data.ip, { ip: String(data.ip), deviceId: data.device ? String(data.device) : undefined, sku: data.sku ? String(data.sku) : undefined });
    }
  };
  replyHandlers.add(onReply);
  try {
    const socket = await openListener();
    const payload = Buffer.from(JSON.stringify({ msg: { cmd: 'scan', data: { account_topic: 'reserve' } } }));
    const send = () => new Promise<Error | null>((resolve) => socket.send(payload, DISCOVERY_PORT, MULTICAST_ADDR, (err) => resolve(err)));
    // Multicast leaves through one adapter at a time; ask on each real network.
    let lastError: Error | null = null;
    let sent = false;
    for (const ip of [...lanAddresses(), null]) {
      if (ip) { try { socket.setMulticastInterface(ip); } catch { continue; } } else if (sent) break;
      const err = await send();
      if (err) lastError = err; else sent = true;
    }
    if (!sent) return { ok: false, devices: [], error: lastError?.message || 'Failed to send discovery packet' };
    await new Promise((resolve) => setTimeout(resolve, timeoutMs));
    return { ok: true, devices: Array.from(found.values()) };
  } catch (err: any) {
    // EADDRINUSE (2026-10-16) — a real, documented Govee LAN-API footgun:
    // another app already using this same protocol on this machine (the
    // real Govee Home app, or e.g. Home Assistant's govee2mqtt) can hold
    // port 4002 exclusively, blocking any other scanner from binding it.
    return {
      ok: false,
      devices: Array.from(found.values()),
      error: err?.code === 'EADDRINUSE'
        ? 'Port 4002 is already in use — close the Govee Home app (or any other Govee integration) and try again.'
        : (err?.message || 'Network error while scanning'),
    };
  } finally {
    stopListening(onReply);
  }
}

export interface GoveeState {
  on: boolean;
  brightness: number; // 0-100
  color: string;       // hex, no #
  kelvin: number;       // 0 = showing `color`, otherwise a white temperature
}

/** Reads a light's real current state (`devStatus`). null = no answer, which
 *  can also mean a firewall is dropping replies to port 4002 — the light may
 *  still be perfectly controllable. */
export async function getGoveeState(ip: string, timeoutMs = 1000): Promise<GoveeState | null> {
  let onReply: ReplyHandler = () => {};
  try {
    const reply = new Promise<GoveeState>((resolve) => {
      onReply = (msg, fromIp) => {
        const d = msg?.data;
        if (fromIp !== ip || msg?.cmd !== 'devStatus' || !d) return;
        resolve({
          on: Number(d.onOff) === 1,
          brightness: Math.max(0, Math.min(100, Number(d.brightness) || 0)),
          color: rgbToHex(Number(d.color?.r) || 0, Number(d.color?.g) || 0, Number(d.color?.b) || 0),
          kelvin: Number(d.colorTemInKelvin) || 0,
        });
      };
    });
    replyHandlers.add(onReply);
    await openListener();
    // UDP drops packets, so ask twice before giving up.
    for (let attempt = 0; attempt < 2; attempt++) {
      await sendCommand(ip, 'devStatus', {});
      const state = await Promise.race([reply, new Promise<null>((r) => setTimeout(() => r(null), timeoutMs / 2))]);
      if (state) return state;
    }
    return null;
  } catch {
    return null;
  } finally {
    stopListening(onReply);
  }
}

function sendCommand(ip: string, cmd: string, data: Record<string, unknown>): Promise<void> {
  return new Promise((resolve, reject) => {
    const socket = dgram.createSocket('udp4');
    const payload = Buffer.from(JSON.stringify({ msg: { cmd, data } }));
    socket.on('error', reject);
    socket.send(payload, CONTROL_PORT, ip, (err) => {
      socket.close();
      if (err) reject(err); else resolve();
    });
  });
}

export async function setGoveeState(ip: string, patch: { on?: boolean; brightness?: number; color?: string; kelvin?: number }): Promise<void> {
  if (patch.on !== undefined) await sendCommand(ip, 'turn', { value: patch.on ? 1 : 0 });
  // Turning off is just that — whether a brightness/color command sent
  // afterwards wakes the light back up isn't documented, so don't find out.
  if (patch.on === false) return;
  if (patch.brightness !== undefined) {
    await sendCommand(ip, 'brightness', { value: Math.max(1, Math.min(100, Math.round(patch.brightness))) }); // documented range 1-100
  }
  if (patch.kelvin) {
    await sendCommand(ip, 'colorwc', { color: { r: 0, g: 0, b: 0 }, colorTemInKelvin: patch.kelvin });
  } else if (patch.color !== undefined) {
    const [r, g, b] = hexToRgb(patch.color);
    await sendCommand(ip, 'colorwc', { color: { r, g, b }, colorTemInKelvin: 0 });
  }
}
