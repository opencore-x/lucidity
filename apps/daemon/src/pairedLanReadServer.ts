import type { ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { PAIRED_LAN_CLOCK_SKEW_MS, PAIRED_LAN_LEASE_MS } from '@lucidity/shared/paired-lan-enrollment';
import {
  PAIRED_LAN_READ_PATH, PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES, PairedLanBindingSchema,
  PairedLanBoundReadSchema, PairedLanProbeSchema, samePairedLanScope,
} from '@lucidity/shared/paired-lan-reads';
import { PAIRED_LAN_WRITE_BYTES, PAIRED_LAN_WRITE_PATH, PairedLanWriteSchema } from '@lucidity/shared/paired-lan-writes';
import type { DirectGrant, DirectWriteDoor } from './room/directWriteDoor.js';
import { OfflineReadDenied, OfflineReadMoved, type OfflineReadSession, type ScopedComputerReads } from './scopedReads.js';

type ServerOptions = {
  cert: string | Buffer;
  key: string | Buffer;
  clientCa: string | Buffer;
  reads: ScopedComputerReads;
  /** Find the current grant by the exact enrolled client certificate fingerprint. */
  session(fingerprint256: string): OfflineReadSession | undefined;
  requireBinding?: boolean;
  /** Present only while Wi-Fi sending is switched on. The door decides what may be written. */
  writes?: {
    door: Pick<DirectWriteDoor, 'send' | 'receipt'>;
    grant(fingerprint256: string): DirectGrant | undefined;
  };
  now?: () => number;
};

function send(response: ServerResponse, status: number, body = '') {
  if (response.destroyed) return;
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body), Connection: 'close' });
  response.end(body);
}

/** The caller owns the listener and must bind it to the intended interface. */
export function createPairedLanReadServer({ cert, key, clientCa, reads, session, requireBinding, writes, now = Date.now }: ServerOptions) {
  if (!clientCa.length) throw new Error('Paired LAN reads require an enrolled client CA.');
  return createServer({
    cert, key, ca: clientCa, requestCert: true, rejectUnauthorized: true,
    minVersion: 'TLSv1.3', maxHeaderSize: 8192, handshakeTimeout: 5000,
    requestTimeout: 5000, headersTimeout: 5000, connectionsCheckingInterval: 1000,
  }, async (request, response) => {
    try {
      const socket = request.socket as TLSSocket;
      const peer = socket.getPeerCertificate();
      const validFrom = Date.parse(peer.valid_from);
      const validTo = Date.parse(peer.valid_to);
      const current = () => {
        const now = Date.now();
        if (socket.destroyed || !socket.authorized || !peer.fingerprint256 || !(validFrom <= now && now < validTo)) return;
        return session(peer.fingerprint256);
      };
      if (!current()) return send(response, 403);
      const write = request.url === PAIRED_LAN_WRITE_PATH ? writes : undefined;
      if (request.method !== 'POST' || (request.url !== PAIRED_LAN_READ_PATH && !write)) return send(response, 404);
      if (request.headers['content-type'] !== 'application/json') return send(response, 415);
      const length = Number(request.headers['content-length']);
      if (!Number.isSafeInteger(length) || length < 1 ||
          length > (write ? PAIRED_LAN_WRITE_BYTES : PAIRED_LAN_REQUEST_BYTES)) return send(response, 413);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > length) return send(response, 413);
        chunks.push(chunk);
      }
      if (size !== length) return send(response, 400);
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      /** The live session, only while it is still the lease the request names. */
      const under = (expected: PairedLanBinding) => {
        const live = current();
        const binding = readBinding(live, now());
        if (binding && binding.leaseId === expected.leaseId && binding.expiresAt === expected.expiresAt &&
            samePairedLanScope(binding.scope, expected.scope)) return live;
      };
      if (write) {
        const parsed = PairedLanWriteSchema.safeParse(input);
        if (!parsed.success || !under(parsed.data.binding)) throw new OfflineReadDenied();
        const { kind, binding, message } = parsed.data;
        const grant = () => under(binding) ? write.grant(peer.fingerprint256) : undefined;
        // A lease with no write grant here, read only or issued before a restart, judges nothing.
        const reply = grant()
          ? await write.door[kind === 'paired-lan-send' ? 'send' : 'receipt']('lan', grant, message)
          : { state: 'unavailable' };
        return send(response, 200, JSON.stringify(reply));
      }
      const probe = PairedLanProbeSchema.safeParse(input);
      if (probe.success) {
        const binding = readBinding(current(), now());
        if (!binding || !samePairedLanScope(binding.scope, probe.data.scope)) throw new OfflineReadDenied();
        return send(response, 200, JSON.stringify(binding));
      }
      const bound = PairedLanBoundReadSchema.safeParse(input);
      if (!bound.success && requireBinding) throw new OfflineReadDenied();
      // The binding can narrow a verified session but carries no authority itself.
      const result = bound.success
        ? await reads.read(bound.data.request, () => under(bound.data.binding))
        : await reads.read(input, current);
      const body = JSON.stringify(result);
      if (Buffer.byteLength(body) > PAIRED_LAN_REPLY_BYTES) return send(response, 500);
      send(response, 200, body);
    } catch (error) {
      send(response, error instanceof OfflineReadMoved ? 409 : error instanceof OfflineReadDenied ? 403 :
        error instanceof SyntaxError ? 400 : 500);
    }
  });
}

type PairedLanBinding = NonNullable<ReturnType<typeof readBinding>>;

function readBinding(session: OfflineReadSession | undefined, now: number) {
  if (!session?.compatible) return;
  const { peer, lease } = session;
  if (!samePairedLanScope(peer, lease) || !Number.isFinite(lease.issuedAt) || lease.issuedAt > now + PAIRED_LAN_CLOCK_SKEW_MS ||
      lease.expiresAt <= now || lease.expiresAt - lease.issuedAt > PAIRED_LAN_LEASE_MS) return;
  const result = PairedLanBindingSchema.safeParse({
    scope: { accountId: peer.accountId, deviceId: peer.deviceId, computerId: peer.computerId, protocol: peer.protocol },
    leaseId: lease.id, expiresAt: lease.expiresAt,
  });
  return result.success ? result.data : undefined;
}
