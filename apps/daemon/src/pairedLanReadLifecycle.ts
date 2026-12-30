import { once } from 'node:events';
import type { Duplex } from 'node:stream';
import { PAIRED_LAN_CLOCK_SKEW_MS } from '@lucidity/shared/paired-lan-enrollment';
import { isPairedLanAddress, samePairedLanScope } from '@lucidity/shared/paired-lan-reads';
import { createPairedLanReadServer } from './pairedLanReadServer.js';
import type { DirectGrant, DirectWriteDoor } from './room/directWriteDoor.js';
import { ScopedComputerReads, type OfflineReadLease, type OfflineReadPeer } from './scopedReads.js';

type Runtime = Omit<OfflineReadPeer, 'deviceId'> & { release: string };
export type VerifiedPairedLanGrant = Readonly<{
  fingerprint256: string;
  peer: OfflineReadPeer;
  lease: OfflineReadLease;
  daemonRelease: string;
}>;

function sameRuntime(a: Runtime, b: Runtime) {
  return a.accountId === b.accountId && a.computerId === b.computerId &&
    a.protocol === b.protocol && a.release === b.release;
}

/** The installation owner supplies verified grants and compatibility from its control path. */
export async function startPairedLanReads(options: {
  enabled?: boolean;
  address: string;
  port: number;
  identity?: { cert: string | Buffer; key: string | Buffer; clientCa: string | Buffer };
  authority?: {
    /** Return undefined on lost pairing, incompatible runtime or withdrawn compatibility evidence. */
    runtime(): Runtime | undefined;
    /** Lookup only independently authorized grants, including offline expiry and known revocation. */
    grant(fingerprint256: string): VerifiedPairedLanGrant | undefined;
    /** The sends this certificate may make, if any. A read grant never implies one. */
    write?(fingerprint256: string): DirectGrant | undefined;
  };
  /** Present only while Wi-Fi sending is switched on. */
  writes?: Pick<DirectWriteDoor, 'send' | 'receipt'>;
  /** `conversations` is consulted only for a lease that covers every conversation. */
  sources: Pick<ConstructorParameters<typeof ScopedComputerReads>[0], 'config' | 'history' | 'conversations'>;
  signal: AbortSignal;
  now?: () => number;
}) {
  const { identity, authority, signal, address, port, now, writes } = options;
  if (!options.enabled || !identity || !authority || signal.aborted) return;
  const runtime = authority.runtime();
  if (!runtime || !runtime.accountId || !runtime.computerId || !runtime.release ||
      !Number.isSafeInteger(runtime.protocol) || runtime.protocol < 1) return;
  if (!isPairedLanAddress(address) || !Number.isInteger(port) || port < 0 || port > 65535)
    throw Error('Paired LAN reads require an explicit private IPv4 listener.');

  const initial = { ...runtime };
  let stopped = false;
  let invalidated = false;
  const current = () => {
    if (stopped || invalidated || signal.aborted) return;
    const live = authority.runtime();
    if (live && sameRuntime(initial, live)) return live;
    invalidated = true;
  };
  const reads = new ScopedComputerReads({ ...options.sources, authority: current, now, clockSkewMs: PAIRED_LAN_CLOCK_SKEW_MS });
  const server = createPairedLanReadServer({
    ...identity, reads, now, requireBinding: true,
    writes: writes && authority.write && { door: writes, grant: fingerprint => authority.write!(fingerprint) },
    session(fingerprint256) {
      const live = current();
      if (!live) return;
      const grant = authority.grant(fingerprint256);
      if (!grant || grant.fingerprint256 !== fingerprint256 || grant.daemonRelease !== live.release ||
          !grant.peer.deviceId || !sameRuntime({ ...grant.peer, release: grant.daemonRelease }, live) ||
          !samePairedLanScope(grant.peer, grant.lease)) return;
      return { peer: grant.peer, lease: grant.lease, compatible: true };
    },
  });
  const sockets = new Set<Duplex>();
  server.on('connection', socket => {
    if (stopped) { socket.destroy(); return; }
    sockets.add(socket);
    socket.once('close', () => sockets.delete(socket));
  });

  let closing: Promise<void> | undefined;
  function close() {
    if (closing) return closing;
    stopped = true;
    signal.removeEventListener('abort', abort);
    closing = new Promise<void>(resolve => server.close(() => resolve()));
    for (const socket of sockets) socket.destroy();
    return closing;
  }
  function abort() { void close(); }
  try {
    const listening = once(server, 'listening', { signal });
    server.listen({ host: address, port, exclusive: true, signal });
    await listening;
    signal.addEventListener('abort', abort, { once: true });
    const bound = server.address();
    if (!current() || !bound || typeof bound === 'string') { await close(); return; }
    return { address: bound.address, port: bound.port, close };
  } catch (error) {
    await close();
    if (!signal.aborted) throw error;
  }
}
