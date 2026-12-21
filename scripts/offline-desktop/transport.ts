import { fork } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { randomUUID } from 'node:crypto';
import { RoomClient, type ClientSocket } from '../../packages/shared/src/roomClient.js';
import { desktopCompatibility } from '../../apps/desktop/src/updates.js';
import type { ComputerPresence, ComputerRuntime, HarnessRequestInput } from '../../packages/shared/src/index.js';
import type { ConnectionView } from '../../apps/desktop/src/protocol.js';
import type { WorkbenchConnection } from '../../apps/desktop/src/workbench.js';
import { account, firstAddress, type Request, type Identity } from './fixture.js';

export function daemon(root: string) {
  const process = fork(fileURLToPath(new URL('./daemon.mts', import.meta.url)), [root], {
    execArgv: ['--import', 'tsx', '--import', fileURLToPath(new URL('./no-network.mjs', import.meta.url))],
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
  });
  let serial = 0;
  const pending = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>();
  process.on('message', (message: { id: number; result?: unknown; error?: string }) => {
    const reply = pending.get(message.id);
    if (!reply) return;
    pending.delete(message.id);
    if (message.error) reply.reject(Error(message.error));
    else reply.resolve(message.result);
  });
  const gone = (error: Error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };
  const exit = new Promise<void>(resolve => process.once('exit', (code) => {
    gone(Error('Fixture daemon exited with code ' + code));
    resolve();
  }));
  process.on('error', gone);
  function call<T = unknown>(request: Request): Promise<T> {
    return new Promise((resolve, reject) => {
      const id = ++serial;
      pending.set(id, { resolve: value => resolve(value as T), reject });
      process.send({ id, request }, error => {
        if (!error) return;
        pending.delete(id);
        reject(error);
      });
    });
  }
  return { call, async close() {
    try { if (process.connected) await call({ kind: 'shutdown' }); }
    finally { if (process.exitCode === null) process.kill(); await exit; }
  } };
}

export type Bootstrap = { runtime: ComputerRuntime };

export function desktopRoute(host: ReturnType<typeof daemon>, identity: Identity, initialAddress = firstAddress) {
  let address = initialAddress, socket: ClientSocket;
  const client = new RoomClient({
    url: initialAddress, deviceId: identity.deviceId, requestId: randomUUID, retryMs: 5, requestTimeoutMs: 1000,
    socket: () => {
      // The saved endpoint and synthetic re-advertisement replace discovery only in this fixture.
      const target = address;
      const conn: ClientSocket = {
        readyState: 0, onopen: null, onmessage: null, onclose: null, onerror: null,
        close(code = 1000) { conn.readyState = 3; conn.onclose?.({ code }); },
        send(raw) {
          const input = JSON.parse(raw) as HarnessRequestInput;
          if (typeof input.id !== 'string') return; // No control or heartbeat needed by the synthetic carrier.
          void host.call({ kind: 'read', address: target, identity, input }).then(
            result => conn.onmessage?.({ data: JSON.stringify(result) }),
            error => conn.onmessage?.({ data: JSON.stringify({ type: 'error', requestId: input.id, message: error.message }) }),
          );
        },
      };
      socket = conn;
      void host.call<ComputerPresence>({ kind: 'dial', address: target, identity }).then(presence => {
        if (conn.readyState === 3) return;
        conn.readyState = 1;
        conn.onopen?.({});
        conn.onmessage?.({ data: JSON.stringify(presence) });
      }, error => conn.close(error.message === 'Fixture address unavailable' ? 1006 : 4403));
      return conn;
    },
  });
  const connection: WorkbenchConnection = {
    client, subscribe: listener => client.subscribe(listener),
    get view(): ConnectionView {
      const { presence, connected } = client;
      const compatibility = desktopCompatibility(presence?.runtime?.managedUpdates === 1, undefined,
        presence?.computer?.id, presence?.runtime?.protocol, null);
      return { auth: 'signed-in', account, connected, presence,
        workReady: !!presence?.runtime && compatibility.ready, compatibility: compatibility.phase };
    },
  };
  return {
    client, connection,
    move(next: string) { address = next; socket.close(1006); },
    observeUnavailablePair(id: string) {
      // This only supplies a presence event for the UI invalidation test.
      // The daemon fixture never authorizes this pairing.
      const presence = client.presence;
      if (!presence?.computer) throw Error('No synthetic pairing to replace');
      socket.onmessage?.({ data: JSON.stringify({ ...presence, daemonConnected: false, computer: { ...presence.computer, id } }) });
    },
  };
}
