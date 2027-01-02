import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createPrivateKey } from 'node:crypto';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { signRequest } from '../../scripts/daemon-archives/r2.mjs';
import { readCatalog, requireOwnerApproval } from '../../scripts/desktop-release/hosted-distribution.mjs';
import { positiveId } from '../../scripts/desktop-release/managed-input.mjs';
import { api, repository } from '../../scripts/prerelease/verify.mjs';
import { catalogPath, limit, sha256 } from './activate-internal-catalog.mjs';
import { fixtureKeys, rehearseCatalog } from './catalog-rehearsal.mjs';

export const rehearsalWorkflow = '.github/workflows/desktop-catalog-live-rehearsal.yml';
export const rehearsalEnvironment = 'desktop-catalog-rehearsal';
export const rehearsalOrigin = 'https://catalog-rehearsal.lucidity.build';
export const rehearsalBucket = 'lucidity-desktop-catalog-rehearsal';

async function boundedText(response) {
  if (!response.body) return '';
  let size = 0;
  const chunks = [];
  for await (const chunk of response.body) {
    size += chunk.length;
    assert(size <= limit, 'Oversized fixture response');
    chunks.push(chunk);
  }
  return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(Buffer.concat(chunks));
}

export async function hostedCatalogRehearsal(env, { get = api, fetch = globalThis.fetch,
  checkout = () => execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim() } = {}) {
  const commit = env.CATALOG_REHEARSAL_COMMIT;
  const ref = 'refs/heads/dev';
  assert(/^[a-f0-9]{40}$/.test(commit ?? '') && env.GITHUB_JOB === 'rehearse' &&
    env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Linux' &&
    env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === ref && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_SHA === commit &&
    env.GITHUB_WORKFLOW_SHA === commit && env.GITHUB_WORKFLOW_REF === `${repository}/${rehearsalWorkflow}@${ref}` &&
    env.GITHUB_RUN_ATTEMPT === '1', 'Dispatch a fresh hosted catalog rehearsal on exact protected dev');
  const run = positiveId(env.GITHUB_RUN_ID);
  const guard = () => {
    const branch = get('branches/dev');
    assert(checkout() === commit && branch.name === 'dev' && branch.protected === true && branch.commit?.sha === commit,
      'Rehearsal must still be on reviewed protected dev');
    requireOwnerApproval(get, run, rehearsalEnvironment, env.CATALOG_REHEARSAL_OWNER);
  };
  guard();
  assert(env.CATALOG_REHEARSAL_ORIGIN === rehearsalOrigin && env.CATALOG_REHEARSAL_BUCKET === rehearsalBucket,
    'Require the fixed fixture Worker and private rehearsal bucket');
  const accountId = env.CATALOG_REHEARSAL_R2_ACCOUNT_ID;
  const accessKeyId = env.CATALOG_REHEARSAL_R2_ACCESS_KEY_ID;
  const secretAccessKey = env.CATALOG_REHEARSAL_R2_SECRET_ACCESS_KEY;
  const token = env.CATALOG_REHEARSAL_WRITE_TOKEN;
  assert(/^[a-f0-9]{32}$/.test(accountId ?? '') && accessKeyId && secretAccessKey && /^[a-f0-9]{64}$/.test(token ?? ''),
    'Require the fixture account ID, bucket-scoped object credentials and fixture write token');
  const privateKey = createPrivateKey(env.CATALOG_REHEARSAL_PRIVATE_KEY ?? '');
  assert(privateKey.asymmetricKeyType === 'ed25519' &&
    sha256(fixtureKeys(privateKey).fixture) === env.CATALOG_REHEARSAL_KEY_SHA256, 'Require the reviewed fixture Ed25519 key');

  const directly = async (url, options) => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000), ...options, redirect: 'manual' });
    assert(!response.redirected && (response.status < 300 || response.status >= 400), 'Rehearsal endpoints must not redirect');
    return response;
  };
  const request = (path, options) => directly(rehearsalOrigin + path, options);
  async function s3(method, key, body) {
    assert(key === '' || key === 'internal.json' || /^backups\/[a-f0-9]{64}\.json$/.test(key), 'Unexpected fixture object');
    const url = new URL(`https://${accountId}.r2.cloudflarestorage.com/${rehearsalBucket}${key ? '/' + key : '?list-type=2&max-keys=1'}`);
    const headers = signRequest({ method, url, accessKeyId, secretAccessKey, payload: body,
      headers: method === 'PUT' ? { 'if-none-match': '*', 'content-type': 'application/json' } : {} });
    const response = await directly(url, { method, headers, body });
    assert.equal(response.status, 200, `Fixture R2 ${method} failed (HTTP ${response.status})`);
    return boundedText(response);
  }
  return rehearseCatalog({ privateKey, token, guard, request, read: () => readCatalog(rehearsalOrigin, directly), bucket: {
    async assertEmpty() {
      const listing = await s3('GET', '');
      assert(listing.includes(`<Name>${rehearsalBucket}</Name>`) && listing.includes('<KeyCount>0</KeyCount>') &&
        listing.includes('<IsTruncated>false</IsTruncated>') && !listing.includes('<Contents>'),
      'Rehearsal requires an empty private fixture bucket');
    },
    get: key => s3('GET', key),
    async create(key, value) { await s3('PUT', key, value); },
  } });
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    console.log(JSON.stringify(await hostedCatalogRehearsal(process.env)));
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
