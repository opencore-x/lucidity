import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { type DaemonReleaseManifest } from '@lucidity/shared';
import { verifyReleaseManifest, daemonRolloutBucket } from './releases.js';
import { downloadDaemonRelease } from './download.js';

const keys = generateKeyPairSync('ed25519');
const publicPem = keys.publicKey.export({ format: 'pem', type: 'spki' }).toString();
const bytes = Buffer.from('a test release archive');
const manifest: DaemonReleaseManifest = {
  schema: 1, channel: 'stable', sequence: 7,
  issuedAt: '2026-10-27T00:00:00.000Z', expiresAt: '2026-11-03T00:00:00.000Z',
  minimumVersion: '0.9.5', withdrawnVersions: [],
  release: { version: '0.10.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz',
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, bytes: bytes.length,
    platforms: ['darwin-arm64'], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 },
  rollout: { percent: 10, salt: 'first' },
};
const options = { keys: { release: publicPem }, channel: 'stable' as const, now: Date.parse('2026-10-28T00:00:00.000Z') };
function signed(value = manifest): string {
  const payload = Buffer.from(JSON.stringify(value));
  return JSON.stringify({ keyId: 'release', payload: payload.toString('base64'), signature: sign(null, payload, keys.privateKey).toString('base64') });
}

test('signed policy survives parsing and cannot be substituted, replayed or moved across channels', () => {
  const first = verifyReleaseManifest(signed(), options);
  assert.deepEqual(first.manifest, manifest);
  assert.deepEqual(verifyReleaseManifest(signed(), { ...options, checkpoint: first.checkpoint }), first);
  assert.throws(() => verifyReleaseManifest(signed({ ...manifest, sequence: 6 }), { ...options, checkpoint: first.checkpoint }), /replay/);
  assert.throws(() => verifyReleaseManifest(signed({ ...manifest, minimumVersion: '0.10.0' }), { ...options, checkpoint: first.checkpoint }), /sequence reuse/);
  const modified = JSON.parse(signed());
  modified.payload = Buffer.from(JSON.stringify({ ...manifest, minimumVersion: '0.1.0' })).toString('base64');
  assert.throws(() => verifyReleaseManifest(JSON.stringify(modified), options), /signature/);
  assert.throws(() => verifyReleaseManifest(signed(), { ...options, keys: {} }), /Unknown/);
  assert.throws(() => verifyReleaseManifest(signed(), { ...options, channel: 'beta' }), /channel/);
  assert.throws(() => verifyReleaseManifest(signed(), { ...options, now: Date.parse('2026-11-04') }), /expired/);
  assert.throws(() => verifyReleaseManifest(signed(), { ...options, now: Date.parse('2026-10-20') }), /future/);
  assert.throws(() => verifyReleaseManifest(' '.repeat(128 * 1024 + 1), options), /size limit/);
});

test('rollout cohort is stable and bounded', () => {
  const buckets = Array.from({ length: 1000 }, (_, i) => daemonRolloutBucket(`computer-${i}`, 'salt'));
  assert.ok(buckets.every((bucket) => bucket >= 0 && bucket < 100));
  assert.equal(daemonRolloutBucket('computer-1', 'salt'), buckets[1]);
  assert.notEqual(daemonRolloutBucket('computer-1', 'next'), buckets[1]);
  assert.ok(buckets.filter((bucket) => bucket < 10).length > 50);
});

test('download publishes only complete verified bytes, without forwarding credentials or following redirects', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-update-download-'));
  try {
    const path = join(dir, 'release.tgz');
    const request: typeof fetch = async (url, init) => {
      assert.equal(url, manifest.release!.archiveUrl);
      assert.equal(init?.redirect, 'error');
      assert.equal(init?.credentials, 'omit');
      assert.deepEqual([...new Headers(init?.headers)], [['accept-encoding', 'identity']]);
      return new Response(bytes);
    };
    await downloadDaemonRelease(manifest.release!, path, { fetch: request });
    assert.deepEqual(await readFile(path), bytes);
    assert.deepEqual(await readdir(dir), ['release.tgz']);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('bad downloads preserve an existing verified archive and remove partial bytes', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'lucidity-update-failure-'));
  try {
    const path = join(dir, 'release.tgz');
    await writeFile(path, 'previous');
    for (const response of [
      () => new Response(Buffer.alloc(bytes.length)),
      () => new Response(bytes.subarray(0, 3)),
      () => new Response(Buffer.alloc(bytes.length + 1)),
      () => new Response(bytes, { headers: { 'content-length': '999' } }),
      () => new Response(null, { status: 302, headers: { location: 'https://example.com' } }),
      () => new Response(new ReadableStream({ start(controller) { controller.enqueue(bytes.subarray(0, 2)); controller.error(new Error('connection lost')); } })),
    ]) {
      await assert.rejects(downloadDaemonRelease(manifest.release!, path, { fetch: async () => response() }));
      assert.equal(await readFile(path, 'utf8'), 'previous');
      assert.deepEqual(await readdir(dir), ['release.tgz']);
    }
    await assert.rejects(downloadDaemonRelease(manifest.release!, path, { fetch: async () => new Response(bytes), signal: AbortSignal.abort() }));
    assert.equal(await readFile(path, 'utf8'), 'previous');
  } finally { await rm(dir, { recursive: true, force: true }); }
});
