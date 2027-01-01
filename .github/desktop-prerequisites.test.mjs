import assert from 'node:assert/strict';
import { generateKeyPairSync, sign } from 'node:crypto';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { sha256 } from '../infra/daemon-updates/activate-internal-catalog.mjs';
import { checkPrerequisites } from '../scripts/desktop-release/check-prerequisites.mjs';

const { privateKey, publicKey } = generateKeyPairSync('ed25519');
const keys = JSON.stringify({ fixture: publicKey.export({ type: 'spki', format: 'pem' }) });
const env = { DESKTOP_RELEASE_OWNER: 'reviewer', DESKTOP_CATALOG_PUBLIC_KEYS: keys, DESKTOP_CATALOG_KEYS_SHA256: sha256(keys) };
const now = Date.parse('2026-10-01');
function catalog(fields = {}) {
  const bytes = Buffer.from(JSON.stringify({ schema: 2, sequence: 6, channel: 'internal', distributionPaused: false,
    issuedAt: '2026-09-30', expiresAt: '2026-10-05', ...fields }));
  return JSON.stringify({ keyId: 'fixture', payload: bytes.toString('base64'),
    signature: sign(null, bytes, privateKey).toString('base64') });
}
const get = path => path.endsWith('/deployment-branch-policies')
  ? { total_count: 1, branch_policies: [{ type: 'branch', name: 'main' }] }
  : { deployment_branch_policy: { custom_branch_policies: true }, protection_rules: [
    { type: 'required_reviewers', reviewers: [{ type: 'User', reviewer: { login: 'reviewer', id: 17 } }] }] };

test('inspect all native environment policies and the current signed predecessor without protected credentials', async () => {
  const raw = catalog();
  const seen = new Set();
  const result = await checkPrerequisites(env, { now, read: () => raw, get(path) {
    assert.match(path, /^environments\/desktop-[a-z0-9-]+(\/deployment-branch-policies)?$/);
    seen.add(path);
    return get(path);
  } });
  assert.equal(seen.size, 10);
  assert.deepEqual(result, { sequence: 6, sha256: sha256(raw) });
  for (const raw of [catalog({ distributionPaused: true }), catalog({ expiresAt: '2026-09-29' }),
    JSON.stringify({ ...JSON.parse(catalog()), signature: 'bad' })])
    await assert.rejects(checkPrerequisites(env, { now, get, read: () => raw }), /prerequisites failed/);
});

test('show every missing environment, wrong reviewer and unavailable feed in one run', async () => {
  await assert.rejects(checkPrerequisites(env, { now, read: () => { throw Error('untrusted network details'); },
    get(path) {
      if (path.includes('desktop-native-')) throw Error('untrusted environment error');
      if (path === 'environments/desktop-publication') return {};
      return get(path);
    } }), error => {
    assert.equal(error.message.match(/desktop-native-/g).length, 3);
    assert.match(error.message, /desktop-publication.*sole reviewer/);
    assert.match(error.message, /catalog routes/);
    assert.doesNotMatch(error.message, /untrusted/);
    return true;
  });
});

test('both official builds check infrastructure before packing with no additional secrets', () => {
  for (const workflow of ['desktop-windows-baseline', 'desktop-hosted-signing']) {
    const yaml = readFileSync(new URL('workflows/' + workflow + '.yml', import.meta.url), 'utf8');
    const [before, after] = yaml.split('run: node scripts/desktop-release/check-prerequisites.mjs');
    assert(after && after.includes('pnpm install'));
    assert.doesNotMatch(before, /secrets\.|pnpm install|environment:/);
    if (workflow.endsWith('baseline')) assert.match(before, /before packaging\r?\n +if: github.event_name == 'workflow_dispatch'/);
  }
});
