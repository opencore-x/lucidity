import { mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { TestContext } from 'node:test';
import type { HostReadRequest } from '../../apps/desktop/src/hostReadClient.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import type { ComputerRuntime } from '../../packages/shared/src/index.js';
import { account, computerId, devices, repoId } from './fixture.js';
import { allowLocalSocket } from './no-network.mjs';
import { daemon } from './transport.js';

export const release = 'fixture-release';
export const key = 'luc_pc_' + 'b'.repeat(64);
export const link = { id: computerId, proof: 'cd'.repeat(32) };
export const signal = new AbortController().signal;
let serial = 0;
export const history = (): HostReadRequest => ({ id: `01900000-0000-7000-8000-${String(++serial).padStart(12, '0')}`, kind: 'workspaces',
  command: { action: 'history', checkout: true, repoId, revision: '1' } });
// The fixture replaces Keychain with a sentinel. Reads fail while it reports itself locked.
let locked = false;
export const lockProtectedStore = (value: boolean) => { locked = value; };
export const encryption = {
  available: async () => !locked,
  encrypt: async (value: string) => Buffer.from(value, 'utf8').reverse(),
  decrypt: async (data: Buffer) => Buffer.from(data).reverse().toString('utf8'),
};

export const readyView = (runtime: ComputerRuntime): ConnectionView => ({ auth: 'signed-in', account, connected: true, workReady: true,
  localComputerId: computerId, device: { id: devices.host, name: 'Synthetic desktop', kind: 'desktop' },
  presence: { type: 'presence', daemonConnected: true, readOnly: true,
    computer: { id: computerId, name: 'Fixture', pairedAt: new Date(0).toISOString(), lastSeenAt: new Date(0).toISOString() },
    runtime: { ...runtime, appVersion: '0.18.0', managedUpdates: 1 } } });

export async function startDaemon(t: TestContext, home: string, grantRoot: string, generation: number, wallClock = true) {
  const root = await mkdtemp(join(home, 'host-read-'));
  await writeFile(join(root, 'seed.json'), JSON.stringify({ generation, revision: '1', grants: {}, wallClock }), { mode: 0o600 });
  const host = daemon(root);
  const response = await host.call<{ socketPath: string; runtime: ComputerRuntime }>({ kind: 'host-read-start', grantRoot });
  const stopAllowing = allowLocalSocket(response.socketPath);
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try { await host.close(); } finally { stopAllowing(); }
  };
  t.after(close);
  return { host, runtime: response.runtime, close };
}
