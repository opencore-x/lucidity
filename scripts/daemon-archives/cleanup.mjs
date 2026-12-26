// node scripts/daemon-archives/cleanup.mjs PUBLIC_KEYS [--delete]
// Removes hosted archives older than the newest four agent versions, judged by the live
// signed catalog. Catalog entries stay. Run retire.mjs for that release first. Dry run
// without --delete.
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { MAX_BUCKET_BYTES, planCleanup, size, total } from './plan.mjs';
import { r2FromEnv } from './r2.mjs';

export async function cleanup({ catalog, client, apply, log = console.log }) {
  const objects = await client.list();
  const plan = planCleanup(catalog, objects);
  log(`live catalog sequence ${catalog.sequence}, keeping ${plan.kept.join(', ')}`);
  log(`bucket holds ${size(total(objects))} in ${objects.length} objects`);
  for (const { key } of plan.unknown) log(`left alone, not an archive the catalog lists: ${key}`);
  for (const { key, clients } of plan.blocked) log(`kept, still recommended by supported ${clients.join(', ')}: ${key}`);
  for (const { key, bytes } of plan.remove) {
    if (apply) await client.remove(key);
    log(`${apply ? 'deleted' : 'would delete'} ${key} (${size(bytes)})`);
  }
  if (!plan.remove.length) log('nothing to delete');
  const after = total(objects) - total(plan.remove);
  log(`${apply ? 'bucket now holds' : 'bucket would hold'} ${size(after)}`);
  return { ...plan, bytesAfter: after };
}

/** Both feed hosts must serve the same unexpired catalog, signed by a trusted key. */
export async function liveCatalog(keys, get = fetch) {
  const [build, my] = await Promise.all(['build', 'my'].map(async domain => {
    const response = await get(`https://api.lucidity.${domain}/computer-releases/catalogs/internal.json`,
      { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    assert.equal(response.status, 200, `Could not read the catalog from lucidity.${domain}`);
    return response.text();
  }));
  assert.equal(build, my, 'The two catalog hosts disagree');
  const { verifyReleaseManifest } = await import('../../apps/daemon/dist/updates/releases.js');
  const { manifest } = verifyReleaseManifest(build, { keys, channel: 'internal' });
  assert.equal(manifest.schema, 2, 'Expected a release catalog');
  return manifest;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [keysFile, flag, ...extra] = process.argv.slice(2);
  try {
    assert(keysFile && (flag === undefined || flag === '--delete') && !extra.length,
      'Usage: node scripts/daemon-archives/cleanup.mjs PUBLIC_KEYS [--delete]');
    const client = r2FromEnv();
    assert(client, 'Set the R2 variables');
    const catalog = await liveCatalog(JSON.parse(await readFile(keysFile, 'utf8')));
    const result = await cleanup({ catalog, client, apply: flag === '--delete' });
    assert(!result.blocked.length, 'STOP: retire the listed entries in the catalog, publish it, then run cleanup again');
    assert(result.bytesAfter <= MAX_BUCKET_BYTES, `STOP: the bucket is over ${size(MAX_BUCKET_BYTES)}`);
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
