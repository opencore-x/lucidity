import { createHash, randomUUID } from 'node:crypto';
import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { isAppError } from '../lib/errors.js';
import {
  LanChallenge, LanEnrollment, LanOffer, LanPair, LanProof, LanSelfRevocation, PAIRED_LAN_CONTROL_REQUEST_BYTES, PAIRED_LAN_ENROLLMENT_WINDOW_MS,
  PAIRED_LAN_LEASE_MS, grantsLanRead, sameLanPair, sameLanWrite, type LanRequest,
} from '@lucidity/shared/paired-lan-enrollment';

type Principal = { accountId: string; deviceRecord: string; computerId?: string; generation?: string };
type Entry = {
  challenge: LanChallenge;
  hostRecord: string;
  proof?: LanRequest;
  response?: LanEnrollment;
};
/** The agent polls every 15 seconds. */
const HOST_SEEN_MS = 60_000;
type Authority = {
  enabled(): boolean;
  /** Wi-Fi sending has its own switch. Without it a write offer is answered as a read offer. */
  writes?(): boolean;
  authenticate(c: Context, role: 'client' | 'host'): Promise<Principal | undefined>;
  deviceRemoved?(c: Context, pair: LanPair): Promise<boolean>;
  pairing(accountId: string, deviceRecord: string): Promise<{
    host: string; generation: string; computerId: string; deviceId: string; clientRelease?: string | null;
    /** The device as the relay names it when it holds Code control. */
    controllerDeviceId?: string;
  } | undefined>;
  compatibility(accountId: string, computerId: string, deviceId: string, release: string): {
    protocol: number; daemonRelease: string;
  } | undefined;
  now?: () => number;
};

export function lanPairGeneration(hostRecord: string, pairedAt: string) {
  return createHash('sha256').update(JSON.stringify([hostRecord, pairedAt])).digest('hex');
}

export function createPairedLanEnrollmentControl(authority: Authority) {
  const app = new Hono();
  const offers = new Map<string, Entry>();
  const now = authority.now ?? Date.now;
  const sizeLimit = bodyLimit({ maxSize: PAIRED_LAN_CONTROL_REQUEST_BYTES });
  const current = (entry: Entry) => offers.get(entry.challenge.id) === entry && entry.challenge.deadline > now();
  /** When each host last said it reads write offers, and offers for every conversation. An older
   * agent cannot read either. */
  const writers = new Map<string, number>();
  const listers = new Map<string, number>();
  const note = (hosts: Map<string, number>, record: string, able: boolean) => {
    if (able) hosts.set(record, now());
    else hosts.delete(record);
  };

  const checked = async (entry: Entry) => {
    const { pair } = entry.challenge;
    const { peer } = pair;
    const pairing = await authority.pairing(peer.accountId, pair.deviceRecord);
    if (!current(entry) || pairing?.host !== entry.hostRecord || pairing.generation !== pair.generation ||
        pairing.computerId !== peer.computerId || pairing.deviceId !== peer.deviceId || pairing.clientRelease !== pair.clientRelease) return false;
    if (entry.challenge.offer.write &&
        (!authority.writes?.() || pairing.controllerDeviceId !== entry.challenge.controllerDeviceId)) return false;
    const live = authority.compatibility(peer.accountId, peer.computerId, peer.deviceId, pair.clientRelease);
    return live?.protocol === peer.protocol && live.daemonRelease === pair.daemonRelease;
  };

  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!authority.enabled()) return c.body(null, 404);
    for (const [id, entry] of offers) if (entry.challenge.deadline <= now()) offers.delete(id);
    await next();
  });

  app.get('/client', async c => {
    const principal = await authority.authenticate(c, 'client');
    const release = c.req.query('release');
    const computerId = c.req.query('computer');
    if (!principal || !release || release.length > 120 || !computerId || computerId.length > 128)
      return c.body(null, 403);
    const pairing = await authority.pairing(principal.accountId, principal.deviceRecord);
    if (!pairing || pairing.computerId !== computerId) return c.body(null, 403);
    if (pairing.clientRelease !== release) return c.body(null, 409);
    const live = authority.compatibility(principal.accountId, computerId, pairing.deviceId, release);
    if (!live) return c.body(null, 409);
    return c.json(LanPair.parse({ peer: { accountId: principal.accountId, deviceId: pairing.deviceId,
      computerId, protocol: live.protocol }, deviceRecord: principal.deviceRecord, generation: pairing.generation,
      clientRelease: release, daemonRelease: live.daemonRelease }));
  });

  app.post('/', sizeLimit, async c => {
    const principal = await authority.authenticate(c, 'client');
    if (!principal) return c.body(null, 403);
    const offer = LanOffer.safeParse(await c.req.json().catch(() => undefined));
    if (!offer.success) return c.body(null, 400);
    const pairing = await authority.pairing(principal.accountId, principal.deviceRecord);
    if (!pairing || pairing.computerId !== offer.data.computerId) return c.body(null, 403);
    if (pairing.clientRelease !== offer.data.release) return c.body(null, 409);
    const live = authority.compatibility(principal.accountId, pairing.computerId, pairing.deviceId, offer.data.release);
    if (!live) return c.body(null, 409);
    for (const [id, entry] of offers) {
      if (entry.challenge.pair.deviceRecord !== principal.deviceRecord || !current(entry)) continue;
      if (!entry.response && entry.challenge.pair.generation === pairing.generation) return c.body(null, 429);
      offers.delete(id);
    }
    if (offers.size >= 1024) return c.body(null, 503);
    const issuedAt = now();
    const { write, conversations, ...narrow } = offer.data;
    const recent = (hosts: Map<string, number>) => (hosts.get(pairing.host) ?? -Infinity) > issuedAt - HOST_SEEN_MS;
    const controllerDeviceId = write && authority.writes?.() && recent(writers) ? pairing.controllerDeviceId : undefined;
    const challenge = LanChallenge.parse({ id: randomUUID(), issuedAt,
      offer: { ...narrow, ...(controllerDeviceId ? { write } : {}), ...(recent(listers) ? { conversations } : {}) },
      deadline: issuedAt + PAIRED_LAN_ENROLLMENT_WINDOW_MS, ...(controllerDeviceId ? { controllerDeviceId } : {}),
      pair: { peer: { accountId: principal.accountId, deviceId: pairing.deviceId, computerId: pairing.computerId,
        protocol: live.protocol }, deviceRecord: principal.deviceRecord, generation: pairing.generation,
        clientRelease: offer.data.release, daemonRelease: live.daemonRelease } });
    offers.set(challenge.id, { challenge, hostRecord: pairing.host });
    return c.json(challenge, 201);
  });

  const match = async (c: Context, role: 'client' | 'host') => {
    const principal = await authority.authenticate(c, role);
    const entry = offers.get(c.req.param('id') ?? '');
    if (!principal || !entry || entry.challenge.pair.peer.accountId !== principal.accountId) return;
    if (role === 'client' ? entry.challenge.pair.deviceRecord !== principal.deviceRecord
      : entry.hostRecord !== principal.deviceRecord || entry.challenge.pair.generation !== principal.generation) return;
    return entry;
  };

  app.put('/requests/:id/proof', sizeLimit, async c => {
    const entry = await match(c, 'client');
    if (!entry || !await checked(entry)) return c.body(null, 403);
    const proof = LanProof.safeParse(await c.req.json().catch(() => undefined));
    if (!proof.success) return c.body(null, 400);
    if (!current(entry) || entry.proof) return c.body(null, 409);
    entry.proof = { ...entry.challenge, ...proof.data };
    return c.body(null, 204);
  });

  app.get('/host', async c => {
    const host = await authority.authenticate(c, 'host');
    if (!host?.generation || !host.computerId) return c.body(null, 403);
    return c.json({ accountId: host.accountId, computerId: host.computerId, generation: host.generation });
  });

  app.get('/pending', async c => {
    const host = await authority.authenticate(c, 'host');
    if (!host) return c.body(null, 403);
    const writer = c.req.query('write') === '1', lister = c.req.query('conversations') === '1';
    note(writers, host.deviceRecord, writer);
    note(listers, host.deviceRecord, lister);
    for (const entry of offers.values()) {
      if (entry.hostRecord === host.deviceRecord && entry.challenge.pair.peer.accountId === host.accountId &&
          entry.challenge.pair.generation === host.generation && entry.proof && !entry.response &&
          (writer || !entry.challenge.offer.write) && (lister || !entry.challenge.offer.conversations) &&
          await checked(entry) && !entry.response) return c.json(entry.proof);
    }
    return c.body(null, 204);
  });

  app.delete('/requests/:id', async c => {
    const entry = await match(c, 'host');
    if (!entry || entry.response) return c.body(null, 403);
    offers.delete(entry.challenge.id);
    return c.body(null, 204);
  });

  app.put('/requests/:id/result', sizeLimit, async c => {
    const entry = await match(c, 'host');
    if (!entry?.proof || !await checked(entry)) return c.body(null, 403);
    const result = LanEnrollment.safeParse(await c.req.json().catch(() => undefined));
    if (!result.success) return c.body(null, 400);
    if (!await checked(entry)) return c.body(null, 403);
    if (entry.response) return c.body(null, 409);
    const { pair, lease } = result.data;
    if (!sameLanPair(entry.challenge.pair, pair) ||
        !grantsLanRead(entry.challenge.offer.read, lease.read, entry.challenge.offer.conversations) ||
        lease.issuedAt < entry.challenge.issuedAt || lease.issuedAt > now() || lease.expiresAt <= now() ||
        lease.expiresAt > entry.challenge.issuedAt + PAIRED_LAN_LEASE_MS ||
        (lease.write && !sameLanWrite(entry.challenge.offer.write, lease.write))) return c.body(null, 403);
    entry.response = result.data;
    return c.body(null, 204);
  });

  app.get('/requests/:id', async c => {
    const entry = await match(c, 'client');
    if (!entry || !await checked(entry)) return c.body(null, 403);
    if (!entry.response || entry.response.lease.expiresAt <= now()) return c.body(null, 204);
    return c.json(entry.response);
  });

  app.post('/self', sizeLimit, async c => {
    const input = LanPair.safeParse(await c.req.json().catch(() => undefined));
    if (!input.success) return c.body(null, 400);
    const pair = input.data;
    const { peer, deviceRecord, generation } = pair;
    const revoked = LanSelfRevocation.parse({ code: 'PAIRED_LAN_REVOKED', deviceRecord, generation });
    let principal;
    try {
      principal = await authority.authenticate(c, 'client');
    } catch (error) {
      if (isAppError(error) && error.code === 'DEVICE_REVOKED' && error.statusCode === 401 &&
          await authority.deviceRemoved?.(c, pair)) return c.json(revoked, 401);
      throw error;
    }
    if (!principal || principal.accountId !== peer.accountId || principal.deviceRecord !== pair.deviceRecord)
      return c.body(null, 403);
    const binding = await authority.pairing(peer.accountId, pair.deviceRecord);
    if (binding?.generation !== pair.generation || binding.computerId !== peer.computerId ||
        binding.deviceId !== peer.deviceId) return c.json(revoked, 403);
    return c.body(null, 204);
  });

  // Independent of the offer table, so known revocation does not depend on API uptime.
  // Compatibility absence never grants renewal and is not a pairing revocation.
  app.post('/status', sizeLimit, async c => {
    const host = await authority.authenticate(c, 'host');
    if (!host) return c.body(null, 403);
    const list = z.array(LanPair).max(100).safeParse(await c.req.json().catch(() => undefined));
    if (!list.success || list.data.some(pair => pair.peer.accountId !== host.accountId)) return c.body(null, 400);
    const revoked: Array<Pick<LanPair, 'deviceRecord' | 'generation'>> = [];
    for (const pair of list.data) {
      const binding = await authority.pairing(host.accountId, pair.deviceRecord);
      if (!binding || binding.host !== host.deviceRecord || binding.generation !== pair.generation ||
          binding.computerId !== pair.peer.computerId || binding.deviceId !== pair.peer.deviceId)
        revoked.push({ deviceRecord: pair.deviceRecord, generation: pair.generation });
    }
    return c.json({ revoked });
  });
  return app;
}
