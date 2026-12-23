import { z } from 'zod';
import {
  LanEndpoint, LanEnrollment, LanRequest, LanPeer, LanPair as LanPairSchema, PAIRED_LAN_CONTROL_REQUEST_BYTES,
  PAIRED_LAN_ENROLLMENT_WINDOW_MS, PAIRED_LAN_LEASE_MS,
  sameLanRead, type LanPair,
} from '@lucidity/shared/paired-lan-enrollment';
import { pairedLanControlClient, type LanControlIdentity } from '@lucidity/shared/paired-lan-control-client';
import { OFFLINE_READ_LEASE_MS, type OfflineReadSession } from '../scopedReads.js';
import { lanClientKey, opensslPairedLanIssuer } from './certificates.js';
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
  issue: ReturnType<typeof opensslPairedLanIssuer>;
  fetch?: typeof fetch;
  now?: () => number;
};

export async function loadLanHostPairing(apiUrl: string, identity: LanControlIdentity, signal: AbortSignal, fetcher?: typeof fetch) {
  const response = await pairedLanControlClient(apiUrl, fetcher)(identity, '/host', 'GET', signal);
  if (response.status === 200) return LanHostSelection.parse(await response.json());
}

function matches(runtime: HostRuntime, pair: LanPair) {
  const { peer } = pair;
  return peer.accountId === runtime.accountId && peer.computerId === runtime.computerId &&
    peer.protocol === runtime.protocol && pair.generation === runtime.generation && pair.daemonRelease === runtime.daemonRelease;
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

/** Supply session() to the TLS server and schedule refresh() from the managed host.
 * Transport failure retains only the original, bounded offline lease. */
export function pairedLanEnrollment(options: Options) {
  const call = pairedLanControlClient(options.apiUrl, options.fetch);
  const now = options.now ?? Date.now;
  let running: Promise<void> | undefined;
  const current = () => options.enabled && !options.signal.aborted ? options.current() : undefined;

  function session(fingerprint256: string): OfflineReadSession | undefined {
    const runtime = current();
    if (!runtime) return;
    const entry = options.store.records().find(value => value.fingerprint256 === fingerprint256);
    if (!entry) return;
    const { pair, lease, endpoint, server } = entry.enrollment;
    if (!matches(runtime, pair) || server !== runtime.serverCertificate || endpoint.hostname !== runtime.endpoint.hostname || endpoint.port !== runtime.endpoint.port ||
        endpoint.serviceName !== runtime.endpoint.serviceName ||
        lease.issuedAt > now() || lease.expiresAt <= now() || lease.expiresAt - lease.issuedAt > OFFLINE_READ_LEASE_MS ||
        (options.authorize(pair, lease.read) ?? 0) < lease.expiresAt) return;
    return { compatible: true, peer: { ...pair.peer }, lease: { ...pair.peer, settings: lease.read.settings,
      history: lease.read.history && { ...lease.read.history }, id: lease.id, issuedAt: lease.issuedAt, expiresAt: lease.expiresAt } };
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
      return !signal.aborted && live?.revision === runtime.revision && live.generation === runtime.generation &&
        live.accountId === runtime.accountId && live.computerId === runtime.computerId &&
        live.daemonRelease === runtime.daemonRelease && live.protocol === runtime.protocol &&
        live.serverCertificate === runtime.serverCertificate && live.endpoint.hostname === runtime.endpoint.hostname && live.endpoint.port === runtime.endpoint.port && live.endpoint.serviceName === runtime.endpoint.serviceName &&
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
      const pending = await call(identity, '/pending', 'GET', signal);
      if (!latest() || pending.status !== 200) return;
      const request = LanRequest.parse(await pending.json());
      const { pair, offer, issuedAt, deadline, id } = request;
      const valid = () => latest() && matches(runtime, pair) && options.store.allowed(pair) &&
        offer.computerId === pair.peer.computerId && offer.release === pair.clientRelease && issuedAt <= now() &&
        deadline > now() && deadline - issuedAt === PAIRED_LAN_ENROLLMENT_WINDOW_MS;
      const resultPath = '/requests/' + id;
      if (!valid()) return;
      const allowedUntil = options.authorize(pair, offer.read);
      if (!lanClientKey(request) || !allowedUntil || allowedUntil <= now()) {
        await call(identity, resultPath, 'DELETE', signal);
        return;
      }
      const saved = options.store.records().find(entry => entry.enrollment.lease.id === id);
      if (saved) {
        if (session(saved.fingerprint256) && sameLanRead(saved.enrollment.lease.read, offer.read))
          await call(identity, resultPath + '/result', 'PUT', signal, saved.enrollment);
        return;
      }
      const certs = await options.issue(request, runtime.endpoint.hostname, signal);
      if (!certs || !valid() || certs.server !== runtime.serverCertificate || certs.validFrom > now()) return;
      const expiresAt = Math.min(issuedAt + PAIRED_LAN_LEASE_MS, allowedUntil, certs.validTo);
      const live = () => valid() && expiresAt > now() && (options.authorize(pair, offer.read) ?? 0) >= expiresAt;
      const enrollment = LanEnrollment.parse({ pair, endpoint: runtime.endpoint,
        anchor: certs.anchor, client: certs.client, server: certs.server,
        lease: { id, issuedAt, expiresAt, read: offer.read } });
      if (!live() || !await options.store.install({ enrollment, fingerprint256: certs.fingerprint256 }, now(), live) || !live()) return;
      await call(identity, resultPath + '/result', 'PUT', signal, enrollment);
    })().finally(() => { if (running === task) running = undefined; });
    running = task;
    return running;
  }

  return { session, refresh, revoke: (pairs: readonly LanPair[]) => options.store.revoke(pairs) };
}

/** The managed host owns this opt-in service, its protected CA and its read policy. */
export async function startPairedLanEnrollment(options: Omit<Options, 'store' | 'issue'> & {
  directory: string;
  issuer: Parameters<typeof opensslPairedLanIssuer>[0];
}) {
  if (!options.enabled || options.signal.aborted) return;
  const store = await PairedLanLeaseStore.open(options.directory);
  if (options.signal.aborted) return;
  const controller = new AbortController();
  const signal = AbortSignal.any([options.signal, controller.signal]);
  const service = pairedLanEnrollment({ ...options, signal, store, issue: opensslPairedLanIssuer(options.issuer) });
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
    session: service.session,
    revoke: service.revoke,
    async close() {
      controller.abort();
      await pending;
    },
  };
}
