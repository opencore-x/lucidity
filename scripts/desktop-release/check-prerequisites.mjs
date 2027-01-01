// Read-only. Collect independent blockers before starting native builds.
// No protected environment, sign-in ticket, or release credential is needed.
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { envelope, sha256 } from '../../infra/daemon-updates/activate-internal-catalog.mjs';
import { api } from '../prerelease/verify.mjs';
import { readCatalogs, requireOwnerApproval, trustedKeys } from './hosted-distribution.mjs';
import { nativeTargets } from './native-acceptance.mjs';

export async function checkPrerequisites(env, { get = api, read = readCatalogs, now = Date.now() } = {}) {
  const issues = [];
  const environments = ['desktop-catalog', 'desktop-publication',
    ...['readiness', 'fresh', 'upgrade'].flatMap(scenario =>
      nativeTargets.map(([target]) => `desktop-native-${scenario}-${target}`))];
  const owner = env.DESKTOP_RELEASE_OWNER;
  if (!/^[a-zA-Z0-9-]+$/.test(owner ?? '')) issues.push('Configure DESKTOP_RELEASE_OWNER');
  else for (const name of environments) {
    try { requireOwnerApproval(get, undefined, name, owner); }
    catch (error) {
      issues.push(error.code === 'ERR_ASSERTION' ? error.message : `Missing or unreadable environment policy for ${name}`);
    }
  }
  let catalog;
  try {
    const keys = trustedKeys(env.DESKTOP_CATALOG_PUBLIC_KEYS, env.DESKTOP_CATALOG_KEYS_SHA256);
    const raw = await read();
    const manifest = envelope(raw, keys);
    assert.equal(manifest.distributionPaused, false, 'Distribution is paused');
    assert(Date.parse(manifest.issuedAt) <= now + 300_000 && Date.parse(manifest.expiresAt) > now,
      'Check the catalog validity window');
    catalog = { sequence: manifest.sequence, sha256: sha256(raw) };
  } catch (error) {
    issues.push(error.code === 'ERR_ASSERTION' ? error.message : 'Check the catalog routes, public keys and signed envelope');
  }
  if (issues.length) throw Error(['Desktop prerequisites failed', ...issues].join('\n'));
  return catalog;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const catalog = await checkPrerequisites(process.env);
    console.log(`Checked policies and signed catalog sequence ${catalog.sequence} (${catalog.sha256}).`);
    console.log('Confirm disposable accounts and ticket issuance separately before dispatching native tests.');
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
