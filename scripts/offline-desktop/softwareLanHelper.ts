import { generateKeyPairSync, randomUUID, sign, X509Certificate, type KeyPairKeyObjectResult } from 'node:crypto';
import { request } from 'node:https';
import { checkServerIdentity } from 'node:tls';
import { setTimeout as delay } from 'node:timers/promises';
import type { pairedLanHelper } from '../../apps/desktop/src/pairedLanHelper.js';
import type { LanEnrollment } from '@lucidity/shared/paired-lan-enrollment';
import { PAIRED_LAN_READ_PATH, PairedLanReadError } from '@lucidity/shared/paired-lan-reads';
import { PAIRED_LAN_WRITE_PATH } from '@lucidity/shared/paired-lan-writes';

/** The Swift helper's contract with a software key, so no keychain or Secure Enclave is involved. */
export function softwareHelper() {
  const keys = new Map<string, KeyPairKeyObjectResult>();
  const installed = new Map<string, string>();
  const network = { reachable: true, delayMs: 0, posts: 0, wrongWritePin: false };
  let selected: { handle: string; enrollment: LanEnrollment } | undefined;
  let closed = false;
  const pem = (der: string) => new X509Certificate(Buffer.from(der, 'base64')).toString();
  const helper: ReturnType<typeof pairedLanHelper> = {
    native: {
      async prepare() {
        const handle = randomUUID(), pair = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
        keys.set(handle, pair);
        return { handle, publicKey: pair.publicKey.export({ type: 'spki', format: 'der' }).toString('base64') };
      },
      sign: async (_revision, handle, message) =>
        sign('sha256', Buffer.from(message), keys.get(handle)!.privateKey).toString('base64'),
      async installIdentity(_revision, handle, enrollment) {
        installed.set(handle, enrollment.client);
        return keys.has(handle);
      },
      matchesIdentity: async (handle, enrollment) => keys.has(handle) && installed.get(handle) === enrollment.client,
      async discard(_revision, handle) {
        keys.delete(handle);
        installed.delete(handle);
        if (selected?.handle === handle) selected = undefined;
      },
    },
    async apply(handle, enrollment) {
      selected = { handle, enrollment };
      return true;
    },
    async withdraw() { selected = undefined; },
    transport: () => ({
      resolveLocal: async () => ['127.0.0.1'],
      async post({ hostname, port, address }, body, signal) {
        network.posts++;
        if (network.delayMs) await delay(network.delayMs, undefined, { signal });
        if (!network.reachable) throw new PairedLanReadError('unreachable');
        const current = selected;
        if (!current) throw new PairedLanReadError('denied');
        const { enrollment, handle } = current;
        const write = /^\{"kind":"paired-lan-(send|receipt)"/.test(body);
        const pinned = Buffer.from(write && network.wrongWritePin ? enrollment.anchor : enrollment.server, 'base64');
        return new Promise((resolve, reject) => {
          const sent = request({
            host: address, port, servername: hostname, method: 'POST', agent: false, signal,
            // The real helper picks the path from the envelope as well.
            path: write ? PAIRED_LAN_WRITE_PATH : PAIRED_LAN_READ_PATH,
            ca: pem(enrollment.anchor), cert: pem(enrollment.client),
            checkServerIdentity: (name, certificate) => checkServerIdentity(name, certificate) ??
              (certificate.raw.equals(pinned) ? undefined : Object.assign(new Error('Unexpected server certificate'),
                { code: 'ERR_TLS_CERT_ALTNAME_INVALID' })),
            key: keys.get(handle)!.privateKey.export({ type: 'pkcs8', format: 'pem' }),
            headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(body) },
          }, response => {
            const chunks: Buffer[] = [];
            response.on('data', (chunk: Buffer) => chunks.push(chunk));
            response.on('end', () => resolve({ status: response.statusCode!, body: Buffer.concat(chunks).toString() }));
          });
          sent.on('error', cause => {
            const { code } = cause as NodeJS.ErrnoException;
            reject(signal.aborted ? signal.reason : new PairedLanReadError(
              code === 'ECONNREFUSED' ? 'unreachable' : code === 'ECONNRESET' ? 'failed' : 'denied', { cause }));
          });
          sent.end(body);
        });
      },
    }),
    close() { closed = true; keys.clear(); selected = undefined; },
  };
  return { helper, network, keys, selected: () => selected, closed: () => closed };
}
