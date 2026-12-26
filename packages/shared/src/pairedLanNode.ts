import { lookup } from 'node:dns/promises';
import { request } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import {
  isPairedLanAddress, pairedLanReadClient, pairedLanTarget, PairedLanReadError, PAIRED_LAN_READ_PATH,
  PAIRED_LAN_REPLY_BYTES, PAIRED_LAN_REQUEST_BYTES, throwIfLanReadAborted, type PairedLanTarget,
} from './pairedLanReads.js';

export type PairedLanNodeEnrollment = PairedLanTarget & {
  serverCa: string | Buffer;
  serverFingerprint256: string;
  clientCert: string | Buffer;
  clientKey: string | Buffer;
};

const connectFailures = new Set([
  'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'ENETDOWN', 'EHOSTDOWN', 'EADDRNOTAVAIL', 'ETIMEDOUT',
]);

/** On systems with mDNS resolution, the OS resolves the enrolled .local name without a hosted service. */
export async function lookupPairedLanHost(hostname: string, signal: AbortSignal): Promise<readonly string[]> {
  const name = pairedLanTarget({ hostname, port: 1 }).hostname;
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(1500)]);
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.aborted ? signal.reason : new PairedLanReadError('unreachable'));
    if (deadline.aborted) return abort();
    deadline.addEventListener('abort', abort, { once: true });
    void lookup(`${name}.`, { all: true, family: 4 }).then(
      addresses => resolve(addresses.map(result => result.address)),
      (error: NodeJS.ErrnoException) => reject(
        error.code && ['ENOTFOUND', 'EAI_AGAIN'].includes(error.code) ? new PairedLanReadError('unreachable') : error,
      ),
    ).finally(() => deadline.removeEventListener('abort', abort));
  });
}

export function nodePairedLanReadClient(enrollment: PairedLanNodeEnrollment, resolveLocal = lookupPairedLanHost) {
  const target = pairedLanTarget(enrollment);
  const { serverCa, clientCert, clientKey } = enrollment;
  const fingerprint = enrollment.serverFingerprint256.toUpperCase();
  if (!serverCa.length || !clientCert.length || !clientKey.length || !/^(?:[0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(fingerprint))
    throw new PairedLanReadError('denied');
  return pairedLanReadClient(target, {
    resolveLocal,
    post(endpoint, body, signal, connectTimeoutMs) {
      throwIfLanReadAborted(signal);
      const length = Buffer.byteLength(body);
      if (!isPairedLanAddress(endpoint.address) || length > PAIRED_LAN_REQUEST_BYTES) throw new PairedLanReadError('denied');
      return new Promise((resolve, reject) => {
        let connected = false;
        let deadline: ReturnType<typeof setTimeout>;
        const req = request({
          host: endpoint.address, port: target.port, servername: target.hostname,
          path: PAIRED_LAN_READ_PATH, method: 'POST',
          agent: false, signal, ca: serverCa, cert: clientCert, key: clientKey,
          minVersion: 'TLSv1.3', rejectUnauthorized: true,
          checkServerIdentity: (host, cert) => checkServerIdentity(host, cert) ??
            (cert.fingerprint256 === fingerprint ? undefined : new PairedLanReadError('denied')),
          headers: { 'Content-Type': 'application/json', 'Content-Length': length, Connection: 'close' },
        }, response => {
          const status = response.statusCode ?? 0;
          if (status !== 200) {
            response.destroy();
            resolve({ status, body: '' });
            return;
          }
          let size = 0;
          const chunks: Buffer[] = [];
          response.on('data', (chunk: Buffer) => {
            size += chunk.length;
            if (size > PAIRED_LAN_REPLY_BYTES) {
              response.destroy(new PairedLanReadError('failed'));
              return;
            }
            chunks.push(chunk);
          });
          response.once('end', () => resolve({ status, body: Buffer.concat(chunks).toString('utf8') }));
          response.once('error', error => reject(new PairedLanReadError('failed', { cause: error })));
        });
        const expire = (code: 'failed' | 'unreachable') => req.destroy(new PairedLanReadError(code));
        deadline = setTimeout(() => expire(connected ? 'failed' : 'unreachable'), connectTimeoutMs);
        req.once('socket', socket => {
          socket.once('connect', () => {
            connected = true;
            clearTimeout(deadline);
            deadline = setTimeout(() => expire('failed'), 1500);
          });
          socket.once('secureConnect', () => {
            clearTimeout(deadline);
            deadline = setTimeout(() => expire('failed'), 8000);
          });
        });
        req.once('close', () => clearTimeout(deadline));
        req.once('error', (error: NodeJS.ErrnoException) => {
          if (error instanceof PairedLanReadError) reject(error);
          else if (!connected && error.code && connectFailures.has(error.code)) reject(new PairedLanReadError('unreachable', { cause: error }));
          // A TLS 1.3 peer can close after secureConnect if it rejects the client certificate.
          // Treat a close before the HTTP response as final once TCP connected.
          else reject(new PairedLanReadError('denied', { cause: error }));
        });
        req.end(body);
      });
    },
  });
}
