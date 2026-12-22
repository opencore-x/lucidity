import type { ServerResponse } from 'node:http';
import { createServer } from 'node:https';
import type { TLSSocket } from 'node:tls';
import { PAIRED_LAN_READ_PATH, PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES } from '@lucidity/shared/paired-lan-reads';
import { OfflineReadDenied, type OfflineReadSession, type ScopedComputerReads } from './scopedReads.js';

type ServerOptions = {
  cert: string | Buffer;
  key: string | Buffer;
  clientCa: string | Buffer;
  reads: ScopedComputerReads;
  /** Find the current grant by the exact enrolled client certificate fingerprint. */
  session(fingerprint256: string): OfflineReadSession | undefined;
};

function send(response: ServerResponse, status: number, body = '') {
  if (response.destroyed) return;
  response.writeHead(status, { 'Cache-Control': 'no-store', 'Content-Type': 'application/json',
    'Content-Length': Buffer.byteLength(body), Connection: 'close' });
  response.end(body);
}

/** The caller owns the listener and must bind it to the intended interface. */
export function createPairedLanReadServer({ cert, key, clientCa, reads, session }: ServerOptions) {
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
      const body = JSON.stringify(await reads.read(input, current));
      if (Buffer.byteLength(body) > PAIRED_LAN_REPLY_BYTES) return send(response, 500);
      send(response, 200, body);
    } catch (error) {
      send(response, error instanceof OfflineReadDenied ? 403 : error instanceof SyntaxError ? 400 : 500);
    }
  });
}
