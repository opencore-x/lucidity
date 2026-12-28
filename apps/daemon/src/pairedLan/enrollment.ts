import { z } from 'zod';
import { X509Certificate } from 'node:crypto';
import {
  LanEndpoint, LanEnrollment, LanRequest, LanPeer, LanPair as LanPairSchema, PAIRED_LAN_CONTROL_REQUEST_BYTES,
  PAIRED_LAN_CLOCK_SKEW_MS, PAIRED_LAN_ENROLLMENT_WINDOW_MS, PAIRED_LAN_LEASE_MS,
  pairedLanLeaseLive, sameLanRead, type LanPair, type LanReadGrant,
} from '@lucidity/shared/paired-lan-enrollment';
import { pairedLanControlClient, type LanControlIdentity } from '@lucidity/shared/paired-lan-control-client';
import { startPairedLanReads, type VerifiedPairedLanGrant } from '../pairedLanReadLifecycle.js';
import type { DirectGrant, DirectWriteDoor } from '../room/directWriteDoor.js';
import { OfflineReadMoved, type OfflineConversationSource } from '../scopedReads.js';
import { lanClientKey, pairedLanIssuer } from './certificates.js';
import { PairedLanLeaseStore } from './leaseStore.js';

export const LanHostSelection = LanPeer.pick({ accountId: true, computerId: true }).extend({
  generation: z.string().regex(/^[a-f0-9]{64}$/),
});
type HostRuntime = z.infer<typeof LanHostSelection> & {
  protocol: number;
  daemonRelease: string;
  endpoint: z.infer<typeof LanEndpoint>;
  serverCertificate: string;
  /** Change with listener identity, approval state, or installation replacement. */
  revision: string;
};
type Options = {
  enabled?: boolean;
  apiUrl: string;
  store: PairedLanLeaseStore;
  signal: AbortSignal;
  identity(): LanControlIdentity | undefined;
  current(): HostRuntime | undefined;
  /** Host policy must explicitly approve the requested read scope and give its absolute deadline. */
  authorize(pair: LanPair, read: LanEnrollment['lease']['read']): number | undefined;
  /** Present only while Wi-Fi sending is switched on. */
  writes?: Pick<DirectWriteDoor, 'holder' | 'send' | 'receipt'>;
  /** Present only while a device that asks may be given every current conversation. Without it the
   * leases that were given that are over too. */
  conversations?: Pick<OfflineConversationSource, 'list' | 'find'>;
  issue: ReturnType<typeof pairedLanIssuer>;
  fetch?: typeof fetch;
  now?: () => number;
};

export async function loadLanHostPairing(apiUrl: string, identity: LanControlIdentity, signal: AbortSignal, fetcher?: typeof fetch) {
  const response = await pairedLanControlClient(apiUrl, fetcher)(identity, '/host', 'GET', signal);
  if (response.status === 200) return LanHostSelection.parse(await response.json());
  // Only a refusal withdraws the pairing. A failing server or proxy says nothing about it.
  if (![401, 403, 404].includes(response.status)) throw Error('Paired LAN control is unavailable.');
}

function matches(runtime: HostRuntime, pair: LanPair) {
  const { peer } = pair;
  return peer.accountId === runtime.accountId && peer.computerId === runtime.computerId &&
    peer.protocol === runtime.protocol && pair.generation === runtime.generation && pair.daemonRelease === runtime.daemonRelease;
}

function sameHostRuntime(live: HostRuntime | undefined, expected: HostRuntime) {
  return live !== undefined && live.revision === expected.revision && live.generation === expected.generation &&
    live.accountId === expected.accountId && live.computerId === expected.computerId &&
    live.daemonRelease === expected.daemonRelease && live.protocol === expected.protocol &&
    live.serverCertificate === expected.serverCertificate && live.endpoint.hostname === expected.endpoint.hostname &&
    live.endpoint.port === expected.endpoint.port && live.endpoint.serviceName === expected.endpoint.serviceName;
}

const revocationStatus = z.strictObject({
  revoked: z.array(LanPairSchema.pick({ deviceRecord: true, generation: true })).max(100),
});

function* statusBatches(pairs: readonly LanPair[]) {
  let batch: LanPair[] = [];
  let bytes = 2; // JSON array brackets
  for (const pair of pairs) {
    const pairBytes = Buffer.byteLength(JSON.stringify(pair), 'utf8');
    if (pairBytes + 2 > PAIRED_LAN_CONTROL_REQUEST_BYTES) throw Error('Oversized paired LAN status record.');
    if (bytes + (batch.length ? 1 : 0) + pairBytes > PAIRED_LAN_CONTROL_REQUEST_BYTES) {
      yield batch;
      batch = [];
      bytes = 2;
    }
    bytes += (batch.length ? 1 : 0) + pairBytes;
    batch.push(pair);
  }
  if (batch.length) yield batch;
}

/** Transport failure retains only the original, bounded offline lease. */
export function pairedLanEnrollment(options: Options) {
  const call = pairedLanControlClient(options.apiUrl, options.fetch);
  const now = options.now ?? Date.now;
  let running: Promise<void> | undefined;
  const current = () => options.enabled && !options.signal.aborted ? options.current() : undefined;
  // Starts the monotonic countdown of saved leases now rather than at their first connection.
  for (const { enrollment } of options.store.records()) pairedLanLeaseLive(enrollment.lease, now());
  /** By lease. Held only in memory, so a restart or a new listener ends sending, and the saved journal
   * stays readable by an agent without Wi-Fi writes. */
  const sends = new Map<string, Pick<DirectGrant, 'deviceId' | 'pairingGeneration' | 'controllerGeneration' | 'worktrees'>>();
  const every = ({ settings }: LanReadGrant): LanReadGrant => ({ ...(settings ? { settings } : {}), conversations: true });
  /** What a lease reads. The journal holds what it would read if it covered one conversation. */
  const readOf = (lease: LanEnrollment['lease']): LanReadGrant => options.store.coversConversations(lease.id)
    ? every(lease.read) : lease.read;
  /** The enrollment as the client gets it, naming what it may read and send to. */
  const issued = (enrollment: LanEnrollment) => {
    const lease = { ...enrollment.lease, read: readOf(enrollment.lease) };
    const found = sends.get(lease.id);
    return { ...enrollment, lease: found ? { ...lease, write: { worktrees: [...found.worktrees] } } : lease };
  };

  function grant(fingerprint256: string): VerifiedPairedLanGrant | undefined {
    const runtime = current();
    if (!runtime) return;
    const entry = options.store.records().find(value => value.fingerprint256 === fingerprint256);
    if (!entry) return;
    const { pair, lease, endpoint, server } = entry.enrollment;
    if (options.store.coversConversations(lease.id) && !options.conversations) return;
    const read = readOf(lease);
    if (!matches(runtime, pair) || server !== runtime.serverCertificate || endpoint.hostname !== runtime.endpoint.hostname || endpoint.port !== runtime.endpoint.port ||
        endpoint.serviceName !== runtime.endpoint.serviceName ||
        lease.issuedAt > now() + PAIRED_LAN_CLOCK_SKEW_MS || lease.expiresAt - lease.issuedAt > PAIRED_LAN_LEASE_MS ||
        !pairedLanLeaseLive(lease, now()) ||
        // A policy deadline counted from now must not refuse a lease because the clock stepped back a little.
        !((options.authorize(pair, read) ?? 0) + PAIRED_LAN_CLOCK_SKEW_MS >= lease.expiresAt)) return;
    return { fingerprint256: entry.fingerprint256, daemonRelease: pair.daemonRelease,
      peer: { ...pair.peer }, lease: { ...pair.peer, settings: read.settings, conversations: read.conversations,
      history: read.history && { ...read.history }, id: lease.id, issuedAt: lease.issuedAt, expiresAt: lease.expiresAt } };
  }

  function writeGrant(fingerprint256: string): DirectGrant | undefined {
    const read = grant(fingerprint256);
    const found = read && sends.get(read.lease.id);
    if (!found) return;
    const { accountId, computerId, protocol } = read.peer;
    return { ...found, accountId, computerId, protocol, version: read.daemonRelease, expiresAt: read.lease.expiresAt };
  }

  async function startReads(reads: Omit<Parameters<typeof startPairedLanReads>[0], 'authority' | 'signal' | 'now' | 'writes' | 'sources'> &
    { sources: Pick<Parameters<typeof startPairedLanReads>[0]['sources'], 'config' | 'history'> }) {
    const live = current();
    if (!reads.enabled || !reads.identity || !live) return;
    if (new X509Certificate(reads.identity.cert).raw.toString('base64') !== live.serverCertificate ||
        (reads.port !== 0 && reads.port !== live.endpoint.port)) return;
    const expected = { ...live, endpoint: { ...live.endpoint } };
    let bound = false;
    const runtime = () => {
      const selected = current();
      if (selected && sameHostRuntime(selected, expected)) {
        const { accountId, computerId, protocol, daemonRelease: release } = selected;
        return { accountId, computerId, protocol, release };
      }
    };
    const listener = await startPairedLanReads({ ...reads, signal: options.signal, now, writes: options.writes,
      // A read of something no longer current must not look like a refusal of the whole lease.
      sources: { ...reads.sources, conversations: options.conversations &&
        { ...options.conversations, gone: () => new OfflineReadMoved() } },
      authority: { runtime, grant: fingerprint => bound ? grant(fingerprint) : undefined,
        write: fingerprint => bound ? writeGrant(fingerprint) : undefined } });
    if (listener) {
      expected.endpoint.port = listener.port;
      bound = true;
    }
    return listener;
  }

  function refresh() {
    if (running) return running;
    const selected = current();
    const auth = options.identity();
    if (!selected || !auth || !LanEndpoint.safeParse(selected.endpoint).success) return;
    const runtime = { ...selected, endpoint: { ...selected.endpoint } };
    const identity = { ...auth };
    const signal = AbortSignal.any([options.signal, AbortSignal.timeout(15_000)]);
    const latest = () => {
      const live = current();
      const active = options.identity();
      return !signal.aborted && sameHostRuntime(live, runtime) &&
        active?.credential === identity.credential && active.installationProof === identity.installationProof;
    };
    const task = (async () => {
      const checkedAt = now();
      const pairs = options.store.records().filter(({ enrollment }) =>
        enrollment.pair.peer.accountId === runtime.accountId && enrollment.lease.expiresAt > checkedAt)
        .map(({ enrollment }) => enrollment.pair);
      let incomplete = false;
      for (const batch of statusBatches(pairs)) {
        if (!latest()) return;
        const result = await call(identity, '/status', 'POST', signal, batch)
          .then(async response => response.status === 200 ? revocationStatus.safeParse(await response.json()) : undefined)
          .catch(() => undefined);
        if (!latest()) return;
        if (!result?.success) {
          incomplete = true;
          continue;
        }
        await options.store.revoke(batch.filter(pair => result.data.revoked.some(entry =>
          entry.deviceRecord === pair.deviceRecord && entry.generation === pair.generation)));
      }
      if (incomplete || !latest()) return;
      // Only an agent that says it can read a write offer, or one for every conversation, is sent one.
      const able = [...(options.writes ? ['write=1'] : []), ...(options.conversations ? ['conversations=1'] : [])];
      const pending = await call(identity, able.length ? '/pending?' + able.join('&') : '/pending', 'GET', signal);
      if (!latest() || pending.status !== 200) return;
      const request = LanRequest.parse(await pending.json());
      const { pair, offer, issuedAt, deadline, id } = request;
      const valid = () => latest() && matches(runtime, pair) && options.store.allowed(pair) &&
        offer.computerId === pair.peer.computerId && offer.release === pair.clientRelease && issuedAt <= now() + PAIRED_LAN_CLOCK_SKEW_MS &&
        deadline > now() && deadline - issuedAt === PAIRED_LAN_ENROLLMENT_WINDOW_MS;
      const resultPath = '/requests/' + id;
      if (!valid()) return;
      let read = offer.read;
      let allowedUntil = options.authorize(pair, read);
      // A conversation the Mac does not allow is left out. Settings is not lost with it.
      if (!allowedUntil && read.settings) {
        read = { settings: true };
        allowedUntil = options.authorize(pair, read);
      }
      const broad = !!options.conversations && !!offer.conversations;
      const granted = broad ? every(offer.read) : read;
      if (broad) allowedUntil = options.authorize(pair, granted);
      if (!lanClientKey(request) || !allowedUntil || allowedUntil <= now()) {
        await call(identity, resultPath, 'DELETE', signal);
        return;
      }
      const saved = options.store.records().find(entry => entry.enrollment.lease.id === id);
      if (saved) {
        if (grant(saved.fingerprint256) && sameLanRead(readOf(saved.enrollment.lease), granted))
          await call(identity, resultPath + '/result', 'PUT', signal, issued(saved.enrollment));
        return;
      }
      const certs = await options.issue(request, runtime.endpoint.hostname, signal);
      if (!certs || !valid() || certs.server !== runtime.serverCertificate || certs.validFrom > now()) return;
      const expiresAt = Math.min(issuedAt + PAIRED_LAN_LEASE_MS, allowedUntil, certs.validTo);
      const live = () => valid() && pairedLanLeaseLive({ id, issuedAt, expiresAt }, now()) &&
        (options.authorize(pair, granted) ?? 0) >= expiresAt;
      const enrollment = LanEnrollment.parse({ pair, endpoint: runtime.endpoint,
        anchor: certs.anchor, client: certs.client, server: certs.server,
        lease: { id, issuedAt, expiresAt, read } });
      if (!live() || !await options.store.install({ enrollment, fingerprint256: certs.fingerprint256 }, now(), live, broad) ||
          !live()) return;
      const kept = new Set(options.store.records().map(entry => entry.enrollment.lease.id));
      for (const lease of sends.keys()) if (!kept.has(lease)) sends.delete(lease);
      const holder = options.writes?.holder();
      // Sending is granted only to the device that holds Code control now.
      if (offer.write && request.controllerDeviceId && holder?.accountId === pair.peer.accountId &&
          holder.deviceId === request.controllerDeviceId) {
        sends.set(id, { deviceId: holder.deviceId, pairingGeneration: pair.generation,
          controllerGeneration: holder.generation, worktrees: offer.write.worktrees });
      }
      await call(identity, resultPath + '/result', 'PUT', signal, issued(enrollment));
    })().finally(() => { if (running === task) running = undefined; });
    running = task;
    return running;
  }

  return { startReads, refresh, revoke: (pairs: readonly LanPair[]) => options.store.revoke(pairs) };
}

/** The managed host owns this opt-in service, its protected CA and its read policy. */
export async function startPairedLanEnrollment(options: Omit<Options, 'store' | 'issue'> & {
  directory: string;
  issuer: Parameters<typeof pairedLanIssuer>[0];
}) {
  if (!options.enabled || options.signal.aborted) return;
  const store = await PairedLanLeaseStore.open(options.directory);
  if (options.signal.aborted) return;
  const controller = new AbortController();
  const signal = AbortSignal.any([options.signal, controller.signal]);
  const service = pairedLanEnrollment({ ...options, signal, store, issue: pairedLanIssuer(options.issuer) });
  let pending: Promise<void> | undefined;
  const tick = () => {
    if (!signal.aborted && !pending) {
      const task = service.refresh()?.catch(() => {
        // Failed control exchanges cannot extend the last verified grant.
      }).finally(() => { if (pending === task) pending = undefined; });
      pending = task;
    }
  };
  const timer = setInterval(tick, 15_000);
  timer.unref();
  const stop = () => clearInterval(timer);
  signal.addEventListener('abort', stop, { once: true });
  tick();
  return {
    startReads: service.startReads,
    revoke: service.revoke,
    async close() {
      controller.abort();
      await pending;
    },
  };
}
