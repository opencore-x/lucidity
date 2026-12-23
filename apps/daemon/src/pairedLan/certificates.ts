import { execFile } from 'node:child_process';
import { createPublicKey, randomBytes, verify, X509Certificate } from 'node:crypto';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join } from 'node:path';
import { promisify } from 'node:util';
import { lanProofMessage, type LanRequest } from '@lucidity/shared/paired-lan-enrollment';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';

const exec = promisify(execFile);
const clientExtensions = `[client]
basicConstraints = critical,CA:FALSE
keyUsage = critical,digitalSignature
extendedKeyUsage = clientAuth
`;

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
 * key stays in its protected file and is opened only by OpenSSL. */
export function opensslPairedLanIssuer(options: {
  openssl: string;
  directory: string;
  caCertificate: string;
  caKey: string;
  serverCertificate: string;
}) {
  if (![options.openssl, options.directory, options.caCertificate, options.caKey, options.serverCertificate].every(isAbsolute))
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
    const temporary = await mkdtemp(join(options.directory, 'lan-issue-'));
    try {
      const publicKey = join(temporary, 'client-public.pem');
      const extensions = join(temporary, 'client-ext.cnf');
      await writeFile(publicKey, key.export({ format: 'pem', type: 'spki' }), { mode: 0o600, flag: 'wx' });
      await writeFile(extensions, clientExtensions, { mode: 0o600, flag: 'wx' });
      signal.throwIfAborted();
      const { stdout } = await exec(options.openssl, ['x509', '-new', '-force_pubkey', publicKey,
        '-CA', options.caCertificate, '-CAkey', options.caKey, '-set_serial', '0x01' + randomBytes(16).toString('hex'),
        '-subj', '/CN=Lucidity Paired LAN Client', '-days', '1', '-sha256', '-extfile', extensions, '-extensions', 'client'],
      { signal, timeout: 5000, maxBuffer: 8192, windowsHide: true });
      const client = new X509Certificate(stdout);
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
      // No OpenSSL stderr, protected paths or credential material cross the control channel.
      return;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  };
}
