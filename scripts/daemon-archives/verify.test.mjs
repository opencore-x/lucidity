import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { requireVerifiedArchives } from './gate.mjs';
import { archiveUrl } from './plan.mjs';
import { archivesDigest, runTitle, verifyArchives } from './verify.mjs';

const data = Buffer.from('a runtime archive');
const artifact = { archiveUrl: archiveUrl('0.20.0', 'darwin-arm64'), bytes: data.length,
  integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` };
const archives = { 'darwin-arm64': artifact };
const verify = (options = {}) => verifyArchives({ version: '0.20.0', archives, digest: archivesDigest(archives),
  wait: async () => {}, log: () => {}, fetch: async () => new Response(data), ...options });

test('the complete public file must match the declared SHA-512', async () => {
  await verify();
  await assert.rejects(verify({ fetch: async () => new Response('a runtime archivX') }), /SHA-512 differs/);
  await assert.rejects(verify({ fetch: async () => new Response('a runtime') }), /size differs/);
  await assert.rejects(verify({ fetch: async () => new Response(null, { status: 302 }) }), /HTTP 302/);
  await assert.rejects(verify({ digest: 'other' }), /digest does not belong/);
  await assert.rejects(verify({ version: '0.21.0' }), /planned address/);
});

const daemon = (version, url) => ({ artifact: { version, runtimeArchives: { 'darwin-arm64': { ...artifact, archiveUrl: url } } } });
const envelope = daemons => JSON.stringify({ payload: Buffer.from(JSON.stringify({ daemons })).toString('base64') });

test('a catalog adding an R2 agent is signed only after its files passed verification', async () => {
  const hosted = daemon('0.20.0', artifact.archiveUrl);
  const catalog = { daemons: [daemon('0.19.0', 'https://api.lucidity.build/a.tgz'), hosted] };
  const previous = envelope([catalog.daemons[0]]);
  const title = runTitle('0.20.0', archives);
  await requireVerifiedArchives(catalog, previous, async () => [{ displayTitle: title, conclusion: 'success' }]);
  for (const runs of [[], [{ displayTitle: title, conclusion: 'failure' }],
    [{ displayTitle: runTitle('0.20.0', { 'darwin-arm64': { ...artifact, bytes: 1 } }), conclusion: 'success' }]])
    await assert.rejects(requireVerifiedArchives(catalog, previous, async () => runs), /0\.20\.0 has no passed/);
  // Nothing new on R2, so there is nothing to ask GitHub about.
  await requireVerifiedArchives(catalog, envelope(catalog.daemons), assert.fail);
});
