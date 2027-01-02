import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { checkout, requireMain } from '../../apps/desktop/scripts/native-package-plan.mjs';
import { signRequest } from '../../scripts/daemon-archives/r2.mjs';
import { api } from '../../scripts/prerelease/verify.mjs';
import { readCatalog, readCatalogBytes, requireDistributionRun, requireOwnerApproval,
  trustedKeys } from '../../scripts/desktop-release/hosted-distribution.mjs';
import { positiveId } from '../../scripts/desktop-release/managed-input.mjs';
import { catalogOrigin, envelope, sha256 } from './activate-internal-catalog.mjs';

const workflow = '.github/workflows/desktop-catalog-cutover.yml';
const apiOrigins = ['https://api.lucidity.build', 'https://api.lucidity.my'];
const bucket = 'lucidity-desktop-catalog';
const environment = 'desktop-catalog';
const hash = /^[a-f0-9]{64}$/;

async function checkRoutes(phase, keys, previous, fetch, now) {
  const after = phase === 'after-switch';
  const checkWorker = after || phase === 'before-switch';
  const origins = checkWorker ? [...apiOrigins, catalogOrigin] : apiOrigins;
  const [raw, ...other] = await Promise.all(origins.map(origin =>
    readCatalog(origin, fetch, after || origin === catalogOrigin ? 'r2-v1' : null)));
  assert(other.every(value => value === raw), 'Catalog routes disagree on the exact envelope bytes');
  const manifest = envelope(raw, keys);
  const issued = Date.parse(manifest.issuedAt);
  const expires = Date.parse(manifest.expiresAt);
  const checkedAt = now();
  assert.equal(manifest.distributionPaused, false, 'Distribution is paused');
  assert(issued <= checkedAt + 300_000 && expires > checkedAt && expires > issued && expires - issued <= 30 * 86400_000,
    'Catalog is outside its validity window');
  const bytes = Buffer.from(raw);
  const digest = sha256(bytes);
  assert(!previous || digest === previous, 'Live catalog differs from the reviewed predecessor SHA-256');
  if (checkWorker) await Promise.all(origins.flatMap(origin => ['GET', 'HEAD'].map(async method => {
    const prefix = origin === catalogOrigin ? '' : '/computer-releases';
    const response = await fetch(`${origin}${prefix}/backups/${digest}.json`, {
      method, redirect: 'error', signal: AbortSignal.timeout(30_000), cache: 'no-store',
    });
    await response.body?.cancel();
    assert(response.status === 404 && !response.redirected, `Private catalog backup route must return 404 on ${origin}`);
  })));
  return { bytes, digest, sequence: manifest.sequence, expiresAt: new Date(expires).toISOString() };
}

function seedObject(env, fetch) {
  const { DESKTOP_CATALOG_SEED_ACCOUNT_ID: accountId, DESKTOP_CATALOG_SEED_ACCESS_KEY_ID: accessKeyId,
    DESKTOP_CATALOG_SEED_SECRET_ACCESS_KEY: secretAccessKey } = env;
  assert(/^[a-f0-9]{32}$/.test(accountId ?? '') && accessKeyId && secretAccessKey,
    'Configure the temporary R2 credential restricted to the private catalog bucket');
  const url = new URL(`https://${accountId}.r2.cloudflarestorage.com/${bucket}/internal.json`);
  // Use the signing helper without the runtime archive client's request retries.
  return async (method, body) => fetch(url, {
    method, redirect: 'error', signal: AbortSignal.timeout(30_000),
    headers: signRequest({ method, url, accessKeyId, secretAccessKey, payload: body,
      headers: body ? { 'if-none-match': '*', 'content-type': 'application/json', 'cache-control': 'no-store' } : {} }),
    body,
  });
}

export async function catalogCutover(env, { get = api, source = checkout, fetch = globalThis.fetch, now = Date.now } = {}) {
  const { CATALOG_CUTOVER_PHASE: phase, CATALOG_CUTOVER_PREVIOUS: previous, GITHUB_JOB: job } = env;
  const seed = job === 'seed';
  assert(['preflight', 'seed', 'before-switch', 'after-switch'].includes(phase) &&
    (job === 'inspect' || seed && phase === 'seed'), 'Run the matching catalog cutover job');
  assert(hash.test(previous ?? '') || (phase === 'preflight' && !previous), 'Supply the reviewed predecessor SHA-256');
  const candidate = source();
  requireDistributionRun(candidate, env, workflow);
  const guard = () => {
    const branch = get('branches/main');
    requireMain(candidate, branch.commit.sha);
    assert(env.GITHUB_REF_PROTECTED === 'true' && branch.name === 'main' && branch.protected === true,
      'Catalog cutover requires protected main');
    if (seed) requireOwnerApproval(get, positiveId(env.GITHUB_RUN_ID), environment, env.DESKTOP_RELEASE_OWNER);
  };
  guard();
  const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, env.CATALOG_CUTOVER_KEYS_SHA256);
  let checked = await checkRoutes(phase, keys, previous, fetch, now);

  if (seed) {
    const object = seedObject(env, fetch);
    const head = await object('HEAD');
    assert(head.status === 404 && !head.redirected, 'Private catalog object must be absent before seeding');
    checked = await checkRoutes(phase, keys, previous, fetch, now);
    guard();
    assert(Date.parse(checked.expiresAt) > now(), 'Catalog expired before seeding');
    const recovery = 'Run the read-only before-switch check to reconcile the seed before taking any further action. Never replay the PUT.';
    const result = await object('PUT', checked.bytes)
      .catch(() => { throw Error(`Catalog seed response was lost. ${recovery}`); });
    assert(result.status === 200 && !result.redirected, `Catalog conditional create returned HTTP ${result.status}. ${recovery}`);
    try {
      const stored = await object('GET');
      assert(stored.status === 200 && !stored.redirected && (await readCatalogBytes(stored)).equals(checked.bytes));
    } catch {
      throw Error(`Catalog seed was not confirmed by exact private readback. ${recovery}`);
    }
  }
  guard();
  return { phase, commit: candidate.commit, sha256: checked.digest, sequence: checked.sequence,
    expiresAt: checked.expiresAt, seeded: seed };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  catalogCutover(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
