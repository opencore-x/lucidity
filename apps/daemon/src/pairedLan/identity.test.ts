import assert from 'node:assert/strict';
import { generateKeyPairSync, randomUUID, sign, X509Certificate } from 'node:crypto';
import { chmod, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { createSecureContext } from 'node:tls';
import { lanProofMessage, type LanChallenge } from '@lucidity/shared/paired-lan-enrollment';
import { pairedLanIssuer } from './certificates.js';
import { lanIdentityBinding, openLanIdentity } from './identity.js';

const skip = process.platform !== 'darwin' && 'macOS protected path checks required';
const binding = lanIdentityBinding(['account', 'computer', 'a'.repeat(64)]);

async function root(t: TestContext) {
  const directory = await mkdtemp(join(await realpath(tmpdir()), 'lan-identity-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  return directory;
}

test('identity is created once, survives restart and names nothing about the owner', { skip }, async t => {
  const dir = await root(t);
  const first = await openLanIdentity(dir, binding);
  const again = await openLanIdentity(dir, binding);
  assert.equal(again.serverCertificate, first.serverCertificate);
  assert.equal(again.port, first.port);
  assert.match(first.serviceName, /^lucidity-[a-f0-9]{16}$/);
  assert.equal(first.hostname, first.serviceName + '.local');
  createSecureContext({ cert: first.tls.cert, key: first.tls.key, ca: first.tls.clientCa });
});

test('damaged files are restored or replaced, and a new pairing gets a new authority', { skip }, async t => {
  const dir = await root(t);
  const first = await openLanIdentity(dir, binding);
  await writeFile(first.issuer.caKey, 'damaged');
  assert.equal((await openLanIdentity(dir, binding)).serverCertificate, first.serverCertificate);
  assert.match(await readFile(first.issuer.caKey, 'utf8'), /PRIVATE KEY/);
  await writeFile(join(first.directory, 'identity.json'), '{"version":1');
  const replaced = await openLanIdentity(dir, binding);
  assert.notEqual(replaced.serverCertificate, first.serverCertificate);
  const paired = await openLanIdentity(dir, lanIdentityBinding(['account', 'computer', 'b'.repeat(64)]));
  assert.notEqual(paired.tls.clientCa, replaced.tls.clientCa);
});

test('an identity readable by others is refused rather than repaired', { skip }, async t => {
  const dir = await root(t);
  const identity = await openLanIdentity(dir, binding);
  await chmod(join(identity.directory, 'identity.json'), 0o644);
  await assert.rejects(openLanIdentity(dir, binding), /restricted to its owner/);
});

test('issues a client certificate for the proved public key only', { skip }, async t => {
  const identity = await openLanIdentity(await root(t), binding);
  const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const now = Date.now();
  const challenge: LanChallenge = {
    id: randomUUID(), issuedAt: now, deadline: now + 90_000,
    pair: { deviceRecord: randomUUID(), generation: 'a'.repeat(64), clientRelease: 'c', daemonRelease: 'd',
      peer: { accountId: 'account', deviceId: 'phone', computerId: 'computer', protocol: 1 } },
    offer: { computerId: 'computer', release: 'c', read: { settings: true },
      publicKey: key.publicKey.export({ format: 'der', type: 'spki' }).toString('base64') },
  };
  const request = { ...challenge,
    signature: sign('sha256', Buffer.from(lanProofMessage(challenge)), key.privateKey).toString('base64') };
  const issue = pairedLanIssuer(identity.issuer);
  const signal = AbortSignal.timeout(10_000);
  const issued = await issue(request, identity.hostname, signal);
  assert.ok(issued);
  const client = new X509Certificate(Buffer.from(issued.client, 'base64'));
  assert.ok(client.verify(new X509Certificate(identity.tls.clientCa).publicKey));
  assert.ok(client.checkPrivateKey(key.privateKey));
  assert.deepEqual(client.keyUsage, ['1.3.6.1.5.5.7.3.2']);
  assert.ok(issued.validFrom <= Date.now() && issued.validTo > now + 3_600_000);
  assert.equal(await issue({ ...request, signature: request.signature.replace(/^.{4}/, 'AAAA') }, identity.hostname, signal), undefined);
  assert.equal(await issue(request, 'other.local', signal), undefined);
});
