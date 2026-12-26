import { createHash, createPrivateKey, generateKeyPairSync, randomBytes, randomInt, X509Certificate } from 'node:crypto';
import { constants } from 'node:fs';
import { mkdir, open, rename, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';
import { assertPrivateControlPath } from '../updates/privateControlPath.js';
import { lanSigningKey, lanSubject, signLanCertificate } from './x509.js';

const day = 24 * 60 * 60_000;
/** Apple rejects private-CA server certificates that live longer than 825 days. */
const serverLifetimeMs = 397 * day;
const caLifetimeMs = 5 * 365 * day;
const renewalMs = 30 * day;

const record = z.strictObject({
  version: z.literal(1),
  binding: z.string().regex(/^[a-f0-9]{64}$/),
  label: z.string().regex(/^lucidity-[a-f0-9]{16}$/),
  port: z.int().min(49152).max(65535),
  ca: z.string().max(4096), caKey: z.string().max(4096),
  server: z.string().max(4096), serverKey: z.string().max(4096),
});
type Identity = z.infer<typeof record>;
const names = { record: 'identity.json', ca: 'ca.pem', caKey: 'ca.key', server: 'server.pem' } as const;
const fileLimit = 32 * 1024;

/** Changes whenever this Mac is paired again, so the old authority is never reused. */
export function lanIdentityBinding(parts: readonly string[]) {
  return createHash('sha256').update(JSON.stringify(parts)).digest('hex');
}

/** Returns undefined when absent. Unsafe ownership, links or permissions throw. */
async function readPrivate(path: string) {
  let info;
  try { info = await assertPrivateControlPath(path, false); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === 'ENOENT') return; throw error; }
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW);
  try {
    const stat = await handle.stat();
    if (stat.dev !== info.dev || stat.ino !== info.ino) throw Error('LAN identity path changed.');
    return stat.size > fileLimit ? '' : await handle.readFile('utf8');
  } finally { await handle.close(); }
}

async function writePrivate(directory: string, name: string, content: string) {
  const temporary = join(directory, `${name}.${randomBytes(8).toString('hex')}.tmp`);
  const handle = await open(temporary, 'wx', 0o600);
  try {
    try { await handle.writeFile(content); await handle.sync(); } finally { await handle.close(); }
    await rename(temporary, join(directory, name));
  } finally { await rm(temporary, { force: true }); }
}

function usable(value: Identity, binding: string, now: number) {
  try {
    const ca = new X509Certificate(value.ca), server = new X509Certificate(value.server);
    return value.binding === binding && ca.ca && !server.ca && server.checkIssued(ca) && server.verify(ca.publicKey) &&
      !!server.checkHost(`${value.label}.local`, { subject: 'never', wildcards: false }) &&
      ca.checkPrivateKey(createPrivateKey(value.caKey)) && server.checkPrivateKey(createPrivateKey(value.serverKey)) &&
      [ca, server].every(cert => Date.parse(cert.validFrom) <= now && Date.parse(cert.validTo) - now > renewalMs);
  } catch { return false; }
}

const keyPair = () => generateKeyPairSync('ec', { namedCurve: 'prime256v1',
  publicKeyEncoding: { type: 'spki', format: 'der' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });

async function create(binding: string, now: number): Promise<Identity> {
  // Neither name carries anything about the account, the computer or a repository.
  const label = `lucidity-${randomBytes(8).toString('hex')}`;
  const authority = keyPair(), host = keyPair();
  const signingKey = await lanSigningKey(authority.privateKey);
  const subject = `CN=${label} authority`;
  const notBefore = new Date(now - 60_000);
  const ca = await signLanCertificate({ role: 'ca', subject, issuer: subject, publicKey: authority.publicKey,
    signingKey, notBefore, notAfter: new Date(now + caLifetimeMs) });
  const server = await signLanCertificate({ role: 'server', subject: `CN=${label}.local`,
    issuer: lanSubject(new X509Certificate(ca).raw), publicKey: host.publicKey, signingKey, notBefore,
    notAfter: new Date(now + serverLifetimeMs), hostname: `${label}.local` });
  return { version: 1, binding, label, port: randomInt(49152, 65536),
    ca, caKey: authority.privateKey, server, serverKey: host.privateKey };
}

/** One record is authoritative. The PEM files the issuer reads are derived from it
 * on every start, so a partial write or a damaged file cannot mix two identities. */
export async function openLanIdentity(root: string, binding: string, now = Date.now()) {
  await assertPrivateControlPath(root, true, true);
  const directory = join(root, 'paired-lan-control');
  await mkdir(directory, { mode: 0o700 }).catch((error: NodeJS.ErrnoException) => { if (error.code !== 'EEXIST') throw error; });
  await assertPrivateControlPath(directory, true);
  const saved = await readPrivate(join(directory, names.record));
  let identity: Identity | undefined;
  try { if (saved) identity = record.parse(JSON.parse(saved)); } catch { /* Damaged: replace it below. */ }
  if (!identity || !usable(identity, binding, now)) {
    identity = await create(binding, now);
    await writePrivate(directory, names.record, JSON.stringify(identity));
  }
  for (const key of ['ca', 'caKey', 'server'] as const) {
    if (await readPrivate(join(directory, names[key])) !== identity[key])
      await writePrivate(directory, names[key], identity[key]);
  }
  return {
    directory,
    hostname: `${identity.label}.local`,
    serviceName: identity.label,
    port: identity.port,
    serverCertificate: new X509Certificate(identity.server).raw.toString('base64'),
    tls: { cert: identity.server, key: identity.serverKey, clientCa: identity.ca },
    issuer: { directory, caCertificate: join(directory, names.ca), caKey: join(directory, names.caKey),
      serverCertificate: join(directory, names.server) },
  };
}
