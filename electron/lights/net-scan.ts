// electron/lights/net-scan.ts — shared local-network helpers for the light
// drivers: which network(s) to search, and one batched /24 sweep. WLED and
// Elgato used to each carry their own copy, and both just took the first
// non-internal adapter — on a PC with Hyper-V/WSL/VirtualBox/a VPN that is
// often a virtual one, so the scan searched a network with no lights on it.
import os from 'node:os';

const VIRTUAL_ADAPTER = /vethernet|virtualbox|vmware|docker|wsl|hyper-v|tailscale|zerotier|hamachi|wireguard|openvpn|nordlynx|\bvpn\b|\btap\b|\btun\d*\b|loopback/i;

function isPrivateLan(ip: string): boolean {
  const [a, b] = ip.split('.').map(Number);
  return a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31);
}

/** This PC's own IPv4 address on each network worth searching. Real adapters
 *  win; virtual/VPN ones are only used when nothing else exists. */
export function lanAddresses(nets: NodeJS.Dict<os.NetworkInterfaceInfo[]> = os.networkInterfaces()): string[] {
  const all: { ip: string; virtual: boolean }[] = [];
  for (const [name, entries] of Object.entries(nets)) {
    for (const net of entries ?? []) {
      if (net.family !== 'IPv4' || net.internal || net.address.startsWith('169.254.')) continue;
      all.push({ ip: net.address, virtual: VIRTUAL_ADAPTER.test(name) });
    }
  }
  const real = all.filter((a) => !a.virtual);
  const pool = real.length ? real : all;
  const lan = pool.filter((a) => isPrivateLan(a.ip));
  return (lan.length ? lan : pool).map((a) => a.ip);
}

/** Probes every address on each local /24 in small batches (not all 254 at
 *  once, to avoid tripping a router's flood protection). */
export async function sweepLan<T>(
  probe: (ip: string) => Promise<T | null>,
  onProgress?: (scanned: number, total: number) => void,
): Promise<T[]> {
  const bases = [...new Set(lanAddresses().map((ip) => ip.split('.').slice(0, 3).join('.')))].slice(0, 3);
  if (!bases.length) throw new Error("Couldn't determine your network's address range");
  const addrs = bases.flatMap((base) => Array.from({ length: 254 }, (_, i) => `${base}.${i + 1}`));
  const BATCH = 24;
  const found: T[] = [];
  for (let i = 0; i < addrs.length; i += BATCH) {
    const results = await Promise.all(addrs.slice(i, i + BATCH).map(probe));
    for (const r of results) if (r) found.push(r);
    onProgress?.(Math.min(i + BATCH, addrs.length), addrs.length);
  }
  return found;
}
