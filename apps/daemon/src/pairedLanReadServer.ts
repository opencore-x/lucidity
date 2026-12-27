import type { ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { PAIRED_LAN_CLOCK_SKEW_MS } from '@lucidity/shared/paired-lan-enrollment';
import {
  PAIRED_LAN_READ_PATH, PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES, PairedLanBindingSchema,
  PairedLanBoundReadSchema, PairedLanProbeSchema, samePairedLanScope,
} from '@lucidity/shared/paired-lan-reads';
import { OFFLINE_READ_LEASE_MS, OfflineReadDenied, OfflineReadMoved, type OfflineReadSession, type ScopedComputerReads } from './scopedReads.js';

type ServerOptions = {
  cert: string | Buffer;
  key: string | Buffer;
  clientCa: string | Buffer;
  reads: ScopedComputerReads;
  /** Find the current grant by the exact enrolled client certificate fingerprint. */
  session(fingerprint256: string): OfflineReadSession | undefined;
  requireBinding?: boolean;
  now?: () => number;
};

function send(response: ServerResponse, status: number, body = '') {
  if (response.destroyed) return;
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body), Connection: 'close' });
  response.end(body);
}

/** The caller owns the listener and must bind it to the intended interface. */
export function createPairedLanReadServer({ cert, key, clientCa, reads, session, requireBinding, now = Date.now }: ServerOptions) {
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
      if (request.method !== 'POST' || request.url !== PAIRED_LAN_READ_PATH) return send(response, 404);
      if (request.headers['content-type'] !== 'application/json') return send(response, 415);
      const length = Number(request.headers['content-length']);
      if (!Number.isSafeInteger(length) || length < 1 || length > PAIRED_LAN_REQUEST_BYTES) return send(response, 413);
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const chunk of request) {
        size += chunk.length;
        if (size > length) return send(response, 413);
        chunks.push(chunk);
      }
      if (size !== length) return send(response, 400);
      const input: unknown = JSON.parse(Buffer.concat(chunks).toString('utf8'));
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
        ? await reads.read(bound.data.request, () => {
          const live = current();
          const binding = readBinding(live, now());
          const expected = bound.data.binding;
          if (binding && binding.leaseId === expected.leaseId && binding.expiresAt === expected.expiresAt &&
              samePairedLanScope(binding.scope, expected.scope)) return live;
        })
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

function readBinding(session: OfflineReadSession | undefined, now: number) {
  if (!session?.compatible) return;
  const { peer, lease } = session;
  if (!samePairedLanScope(peer, lease) || !Number.isFinite(lease.issuedAt) || lease.issuedAt > now + PAIRED_LAN_CLOCK_SKEW_MS ||
      lease.expiresAt <= now || lease.expiresAt - lease.issuedAt > OFFLINE_READ_LEASE_MS) return;
  const result = PairedLanBindingSchema.safeParse({
    scope: { accountId: peer.accountId, deviceId: peer.deviceId, computerId: peer.computerId, protocol: peer.protocol },
    leaseId: lease.id, expiresAt: lease.expiresAt,
  });
  return result.success ? result.data : undefined;
}
