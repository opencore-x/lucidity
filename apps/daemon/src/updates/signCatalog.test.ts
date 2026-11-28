import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { signReleaseCatalog } from './signCatalog.js';
import { verifyReleaseManifest } from './releases.js';

test('catalog signing binds artifact bytes, trusted keys and immutable published declarations', async (t) => {
  const directory = await mkdtemp(join(tmpdir(), 'lucidity-catalog-signing-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const archive = join(directory, 'fixture.tgz'), bytes = Buffer.from('verified archive fixture');
  await writeFile(archive, bytes);
  const pair = generateKeyPairSync('ed25519');
  const now = Date.now();
  const options = { keyId: 'release', privateKey: pair.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    keys: { release: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() }, artifacts: { '1.0.0': archive }, now };
  const catalog = { schema: 2, channel: 'internal', sequence: 1, issuedAt: new Date(now - 1000).toISOString(),
    expiresAt: new Date(now + 3600_000).toISOString(), minimumVersion: '1.0.0', withdrawnVersions: [], distributionPaused: false,
    rollout: { percent: 0, salt: 'test' }, serverProtocols: [1], clients: [], daemons: [{ clientProtocols: [1], serverProtocols: [1], features: [],
      artifact: { version: '1.0.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-1.0.0.tgz', bytes: bytes.length,
        integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, updateProtocol: 1, stateEpoch: 1, nodeMinimum: '22.13.0', platforms: ['darwin-arm64'] } }] };
  const complete = structuredClone(catalog);
  Object.assign(complete.daemons[0]!.artifact, { runtimeArchives: { 'darwin-arm64': {
    archiveUrl: 'https://updates.example.com/1.0.0/darwin-arm64.tgz', bytes: bytes.length,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  } } });
  await assert.rejects(signReleaseCatalog(complete, options), /Missing verified archive for 1.0.0:darwin-arm64/);
  const platformArchive = join(directory, 'platform.tgz'); await writeFile(platformArchive, bytes);
  const completeOptions = { ...options, artifacts: { ...options.artifacts, '1.0.0:darwin-arm64': platformArchive } };
  const completeEnvelope = await signReleaseCatalog(complete, completeOptions);
  await signReleaseCatalog({ ...complete, sequence: 2 }, { ...options, previous: completeEnvelope, artifacts: {} });
  await writeFile(platformArchive, Buffer.alloc(bytes.length));
  await assert.rejects(signReleaseCatalog(complete, completeOptions), /Archive integrity differs for 1.0.0:darwin-arm64/);
  const first = await signReleaseCatalog(catalog, options);
  assert.equal(verifyReleaseManifest(first, { keys: options.keys, channel: 'internal', now }).manifest.sequence, 1);
  const next = { ...catalog, sequence: 2, distributionPaused: true };
  const second = await signReleaseCatalog(next, { ...options, previous: first, artifacts: {} });
  assert.equal(verifyReleaseManifest(second, { keys: options.keys, channel: 'internal', now }).manifest.sequence, 2);
  await assert.rejects(signReleaseCatalog(next, options), /previous signed catalog/);
  await assert.rejects(signReleaseCatalog(catalog, { ...options, previous: first }), /sequence must advance/);
  const forged = JSON.parse(first); forged.signature = Buffer.alloc(64).toString('base64');
  await assert.rejects(signReleaseCatalog(next, { ...options, previous: JSON.stringify(forged) }), /signature verification/);
  await assert.rejects(signReleaseCatalog({ ...next, daemons: [{ ...catalog.daemons[0], features: ['rewritten'] }] }, { ...options, previous: first }), /immutable/);
  await assert.rejects(signReleaseCatalog(catalog, { ...options, artifacts: {} }), /Missing verified archive/);
  await writeFile(archive, Buffer.alloc(bytes.length));
  await assert.rejects(signReleaseCatalog(catalog, options), /integrity differs/);
  const wrong = generateKeyPairSync('ed25519');
  await assert.rejects(signReleaseCatalog(catalog, { ...options, privateKey: wrong.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() }), /trusted Ed25519/);
  await assert.rejects(signReleaseCatalog(next, { ...options, previous: first, now: now + 7200_000 }), /expired/);
  // A fresh catalog can extend an authentic predecessor whose old validity window ended.
  const later = { ...next, issuedAt: new Date(now + 7200_000).toISOString(), expiresAt: new Date(now + 10800_000).toISOString() };
  await signReleaseCatalog(later, { ...options, previous: first, artifacts: {}, now: now + 7200_000 });
});
