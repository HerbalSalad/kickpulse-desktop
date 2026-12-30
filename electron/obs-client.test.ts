// electron/obs-client.test.ts — covers the auto-reconnect behavior added
// 2026-11-01 (see obs-client.ts's own header comment on lastUrl/
// explicitlyDisconnected/wasConnected/reconnectTimer): a connection that
// drops AFTER succeeding should retry in the background; an explicit
// disconnectObs() call, or a connection that never succeeded in the first
// place, should not. obs-client.ts has no Electron-API dependency of its
// own, so only its one real external dependency (obs-websocket-js) needs
// mocking — everything else here runs as plain Node.
//
// Real timers, not fake ones — scheduleReconnect's setTimeout races against
// a real dynamic `import('obs-websocket-js')` on every attempt, and under
// Vite's SSR module loader (even mocked) that crosses a genuine async
// boundary fake timers' microtask-flushing can't fast-forward through.
// Waits below use the real delay plus a buffer margin instead.
import { describe, it, expect, vi, beforeEach } from 'vitest';

const mocks = vi.hoisted(() => {
  class FakeOBS {
    listeners: Record<string, Array<(data?: unknown) => void>> = {};
    on(event: string, cb: (data?: unknown) => void): void {
      (this.listeners[event] ||= []).push(cb);
    }
    emit(event: string, data?: unknown): void {
      (this.listeners[event] || []).forEach((cb) => cb(data));
    }
    connect(): Promise<void> {
      return mocks.connectImpl();
    }
    disconnect(): Promise<void> {
      return Promise.resolve();
    }
    call(method: string): Promise<unknown> {
      if (method === 'GetSceneList') return Promise.resolve({ scenes: [], currentProgramSceneName: null });
      return Promise.resolve({ outputActive: false, outputDuration: 0 });
    }
  }
  return {
    instances: [] as FakeOBS[],
    // Reassigned per-test to control whether the NEXT connect() attempt
    // succeeds or fails — connect() above always calls through this
    // indirection so a single test can simulate "OBS just isn't up yet,
    // then comes back."
    connectImpl: (): Promise<void> => Promise.resolve(),
    FakeOBS,
  };
});

// Mocks the '/json' subpath specifically — obsProtocolClient.ts's real
// import() targets that exact specifier (not the bare package name) as of
// the 2026-11-09 msgpack/json subprotocol fix (see that file's own header
// comment), so this has to match it exactly or the mock silently stops
// intercepting and the test hits a real network call instead.
vi.mock('obs-websocket-js/json', () => ({
  default: class {
    constructor() {
      const inst = new mocks.FakeOBS();
      mocks.instances.push(inst);
      return inst as unknown as InstanceType<typeof mocks.FakeOBS>;
    }
  },
}));

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

describe('obs-client auto-reconnect', () => {
  let obsClient: typeof import('./obs-client');

  beforeEach(async () => {
    vi.resetModules();
    mocks.instances.length = 0;
    mocks.connectImpl = () => Promise.resolve();
    obsClient = await import('./obs-client');
  });

  it('reconnects automatically after a connection that had succeeded drops', async () => {
    await obsClient.client.connect('ws://127.0.0.1:4455', '');
    expect(obsClient.client.getStatus().connected).toBe(true);
    expect(mocks.instances).toHaveLength(1);

    // Simulate OBS crashing/restarting mid-stream.
    mocks.instances[0].emit('ConnectionClosed');
    expect(obsClient.client.getStatus().connected).toBe(false);

    await sleep(3300); // scheduleReconnect's default delay (3000ms) + buffer

    expect(mocks.instances).toHaveLength(2); // a reconnect attempt actually fired
    expect(obsClient.client.getStatus().connected).toBe(true); // and it succeeded
  }, 10_000);

  it('keeps retrying with backoff if OBS is still down, then recovers once it is back', async () => {
    await obsClient.client.connect('ws://127.0.0.1:4455', '');
    mocks.instances[0].emit('ConnectionClosed');

    mocks.connectImpl = () => Promise.reject(new Error('OBS not reachable'));
    await sleep(3300); // 1st retry (~3000ms) — fails
    expect(mocks.instances).toHaveLength(2);
    expect(obsClient.client.getStatus().connected).toBe(false);

    mocks.connectImpl = () => Promise.resolve();
    await sleep(6500); // 2nd retry (backed off to ~6000ms) — succeeds
    expect(mocks.instances).toHaveLength(3);
    expect(obsClient.client.getStatus().connected).toBe(true);
  }, 15_000);

  it('does not auto-reconnect after an explicit disconnectObs() call', async () => {
    await obsClient.client.connect('ws://127.0.0.1:4455', '');
    await obsClient.client.disconnect();
    mocks.instances[0].emit('ConnectionClosed'); // a late/straggling event from the old client

    await sleep(3300); // well past when a reconnect would have fired, if one had been scheduled

    expect(mocks.instances).toHaveLength(1); // no reconnect attempt was ever made
    expect(obsClient.client.getStatus().connected).toBe(false);
  }, 10_000);

  it('does not loop forever if the very first connect attempt fails', async () => {
    mocks.connectImpl = () => Promise.reject(new Error('bad url'));
    await expect(obsClient.client.connect('ws://127.0.0.1:9999', '')).rejects.toThrow();

    await sleep(3300);

    expect(mocks.instances).toHaveLength(1); // never having connected, there's nothing to silently retry
  }, 10_000);

  it('keeps trying on launch until OBS is opened, without showing an error', async () => {
    mocks.connectImpl = () => Promise.reject(new Error('OBS not reachable'));
    obsClient.client.connectInBackground('ws://127.0.0.1:4455', '');
    await sleep(500);
    expect(obsClient.client.getStatus()).toMatchObject({ connected: false, connecting: false, retrying: true });
    expect(obsClient.client.getStatus().error).toBeUndefined();

    mocks.connectImpl = () => Promise.resolve();
    await sleep(3000);
    expect(obsClient.client.getStatus()).toMatchObject({ connected: true, retrying: false });
  }, 10_000);

  it('stops retrying on a wrong password, and says so', async () => {
    mocks.connectImpl = () => Promise.reject(Object.assign(new Error('Authentication failed.'), { code: 4009 }));
    obsClient.client.connectInBackground('ws://127.0.0.1:4455', 'wrong');
    await sleep(3500);
    expect(mocks.instances).toHaveLength(1);
    expect(obsClient.client.getStatus()).toMatchObject({ retrying: false, errorCode: 4009 });
  }, 10_000);

  it('ignores the old connection closing after a new one is up', async () => {
    await obsClient.client.connect('ws://127.0.0.1:4455', '');
    await obsClient.client.connect('ws://127.0.0.1:4456', '');
    mocks.instances[0].emit('ConnectionClosed');
    expect(obsClient.client.getStatus().connected).toBe(true);
  });

  it('a disconnect during a connection attempt wins', async () => {
    let finish = (): void => {};
    mocks.connectImpl = () => new Promise<void>((r) => { finish = r; });
    const attempt = obsClient.client.connect('ws://127.0.0.1:4455', '');
    attempt.catch(() => {});
    await sleep(100);
    await obsClient.client.disconnect();
    finish();
    await expect(attempt).rejects.toThrow();
    expect(obsClient.client.getStatus().connected).toBe(false);
  });
});
