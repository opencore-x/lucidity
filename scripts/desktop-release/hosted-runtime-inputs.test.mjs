import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { PLATFORMS } from '../daemon-archives/plan.mjs';
import { nodeDistribution, verifyNodeDownload } from './hosted-node.mjs';
import { runtimeReceipt } from './hosted-runtime-inputs.mjs';

test('each release platform has a pinned official Node distribution', () => {
  const pins = PLATFORMS.map(nodeDistribution);
  assert.deepEqual(pins.map(pin => pin.filename), [
    'node-v22.24.0-darwin-arm64.tar.gz', 'node-v22.24.0-darwin-x64.tar.gz', 'node-v22.24.0-win-x64.zip',
  ]);
  for (const pin of pins) {
    assert.equal(pin.url, `https://nodejs.org/dist/${pin.version}/${pin.filename}`);
    assert.match(pin.sha256, /^[a-f0-9]{64}$/);
  }
  assert.equal(new Set(pins.map(pin => pin.sha256)).size, PLATFORMS.length);
  assert.throws(() => nodeDistribution('linux-x64'), /Unsupported/);
});

test('verifies exact downloaded bytes and rejects corruption and HTTP errors', async t => {
  const root = await mkdtemp(join(tmpdir(), 'hosted-node-fixture-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const bytes = Buffer.from('test distribution');
  const expected = createHash('sha256').update(bytes).digest('hex');
  const output = join(root, 'download');
  await verifyNodeDownload(new Response(bytes), output, expected);
  assert.deepEqual(await readFile(output), bytes);
  await assert.rejects(verifyNodeDownload(new Response('different bytes'), join(root, 'different'), expected), /SHA-256 mismatch/);
  await assert.rejects(verifyNodeDownload(new Response(null, { status: 404 }), join(root, 'missing'), expected), /returned HTTP 404/);
});

test('receipt preserves the verified source and rejects an incomplete matrix or swapped platform', () => {
  const managed = { commit: 'a'.repeat(40), tree: 'b'.repeat(40), runId: 31, attempt: 2, prereleaseRunId: 10, release: { platforms: PLATFORMS } };
  const toolchain = { ...nodeDistribution('darwin-x64'), npmVersion: '10.9.9', nodeBinary: '/runner/private/path' };
  const archive = { platform: 'darwin-x64', bytes: 8, sha256: 'c'.repeat(64) };
  assert.deepEqual(runtimeReceipt(managed, toolchain, archive), { schema: 1, managed,
    toolchain: { platform: 'darwin-x64', node: 'v22.24.0', npm: '10.9.9', sha256: toolchain.sha256 }, archive });
  assert.throws(() => runtimeReceipt({ ...managed, release: { platforms: ['darwin-x64'] } }, toolchain, archive), /complete Desktop runtime matrix/);
  assert.throws(() => runtimeReceipt(managed, toolchain, { ...archive, platform: 'darwin-arm64' }), /target differs/);
});
