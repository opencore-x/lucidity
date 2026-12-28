import { createPublicKey, verify, X509Certificate } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import {
  lanProofMessage, PAIRED_LAN_CLOCK_SKEW_MS, PAIRED_LAN_LEASE_MS, type LanRequest,
} from '@lucidity/shared/paired-lan-enrollment';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import { lanSigningKey, lanSubject, signLanCertificate } from './x509.js';

// TLS must not end a connection before the lease does.
const clientLifetimeMs = PAIRED_LAN_LEASE_MS + 60 * 60_000;

export function lanClientKey(request: LanRequest) {
  try {
    const der = Buffer.from(request.offer.publicKey, 'base64');
    const key = createPublicKey({ key: der, format: 'der', type: 'spki' });
    if (key.asymmetricKeyType !== 'ec' || key.asymmetricKeyDetails?.namedCurve !== 'prime256v1' ||
        key.export({ format: 'der', type: 'spki' }).toString('base64') !== request.offer.publicKey) return;
    if (verify('sha256', Buffer.from(lanProofMessage(request)), key, Buffer.from(request.signature, 'base64'))) return key;
  } catch { /* Invalid proof or public key. */ }
}

/** A dedicated installation CA is supplied by the host identity owner. The CA
 * key stays in its protected file and never leaves this process. */
export function pairedLanIssuer(options: {
  directory: string;
  caCertificate: string;
  caKey: string;
  serverCertificate: string;
}) {
  if (![options.directory, options.caCertificate, options.caKey, options.serverCertificate].every(isAbsolute))
    throw Error('Paired LAN issuer requires installation-owned absolute paths.');
  return async (request: LanRequest, hostname: string, signal: AbortSignal) => {
    const key = lanClientKey(request);
    if (!key) return;
    await assertPrivateControlPath(options.directory, true);
    await assertPrivateControlPath(options.caKey, false);
    const [anchor, server] = await Promise.all([options.caCertificate, options.serverCertificate]
      .map(async path => {
        await assertPrivateControlPath(path, false);
        return new X509Certificate(await readFile(path));
      }));
    if (!anchor!.ca || server!.ca || !server!.checkIssued(anchor!) || !server!.verify(anchor!.publicKey) ||
        !server!.checkHost(hostname, { subject: 'never', wildcards: false })) return;
    try {
      signal.throwIfAborted();
      const now = Date.now();
      const client = new X509Certificate(await signLanCertificate({ role: 'client',
        subject: 'CN=Lucidity Paired LAN Client', issuer: lanSubject(anchor!.raw),
        publicKey: key.export({ format: 'der', type: 'spki' }),
        signingKey: await lanSigningKey(await readFile(options.caKey)),
        notBefore: new Date(now - PAIRED_LAN_CLOCK_SKEW_MS), notAfter: new Date(now + clientLifetimeMs) }));
      signal.throwIfAborted();
      if (!client.checkIssued(anchor!) || !client.verify(anchor!.publicKey) || client.ca ||
          client.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') !== request.offer.publicKey) return;
      const certificates = [anchor!, server!, client];
      return {
        anchor: anchor!.raw.toString('base64'), server: server!.raw.toString('base64'), client: client.raw.toString('base64'),
        fingerprint256: client.fingerprint256,
        validFrom: Math.max(...certificates.map(cert => Date.parse(cert.validFrom))),
        validTo: Math.min(...certificates.map(cert => Date.parse(cert.validTo))),
      };
    } catch {
      // No protected paths or credential material cross the control channel.
      return;
    }
  };
}
