// node scripts/daemon-archives/publish.mjs ASSEMBLED_RELEASE_DIRECTORY [--publish]
// Uploads a release's runtime archives to R2 without replacing anything, then downloads
// each one from its public address with the updater's own code. Dry run without --publish.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { archiveKey, archiveUrl } from './plan.mjs';
import { r2FromEnv } from './r2.mjs';

export const MAX_BUCKET_BYTES = 8e9;
export const size = bytes => `${(bytes / 1e9).toFixed(2)} GB`;
const total = objects => objects.reduce((sum, object) => sum + object.bytes, 0);

/** Every local file matches the declaration, and the declaration names the planned addresses. */
export async function checkedArchives(release, files) {
  const { version, platforms, runtimeArchives } = release;
  assert(platforms?.length && runtimeArchives, 'Release declares no runtime archives');
  const archives = [];
  for (const platform of platforms) {
    const artifact = runtimeArchives[platform];
    assert(artifact, `Release has no ${platform} archive`);
    assert.equal(artifact.archiveUrl, archiveUrl(version, platform),
      `${platform} is declared at another address. Plan addresses with plan.mjs before packing`);
    const path = files[`${version}:${platform}`];
    assert(path, `No local file for ${platform}`);
    assert.equal((await stat(path)).size, artifact.bytes, `${platform} size differs from the declaration`);
    const hash = createHash('sha512');
    for await (const chunk of createReadStream(path)) hash.update(chunk);
    assert.equal(`sha512-${hash.digest('base64')}`, artifact.integrity, `${platform} SHA-512 differs from the declaration`);
    archives.push({ platform, artifact, path, key: archiveKey(version, platform) });
  }
  return archives;
}

export async function publishArchives({ release, files, client, verify, apply, log = console.log }) {
  const archives = await checkedArchives(release, files);
  for (const { artifact } of archives) log(`local file matches: ${artifact.archiveUrl} (${artifact.bytes} bytes)`);
  if (!client) {
    assert(!apply, 'Set the R2 variables before publishing');
    return log('Dry run without R2 settings. The bucket was not read and nothing was uploaded.');
  }
  const objects = await client.list();
  const held = new Map(objects.map(object => [object.key, object.bytes]));
  for (const { key, artifact } of archives)
    assert(!held.has(key) || held.get(key) === artifact.bytes, `${key} already holds a different file. Published archives are never replaced`);
  const missing = archives.filter(({ key }) => !held.has(key));
  const after = total(objects) + missing.reduce((sum, { artifact }) => sum + artifact.bytes, 0);
  log(`bucket holds ${size(total(objects))}, ${size(after)} with this release`);
  assert(after <= MAX_BUCKET_BYTES, `The bucket would pass ${size(MAX_BUCKET_BYTES)}. Run cleanup.mjs before publishing`);
  if (!apply) return log(`Dry run. Would upload ${missing.length} of ${archives.length}. Add --publish.`);
  for (const { key, path, artifact, platform } of archives) {
    if (!held.has(key)) {
      log(`uploading ${key}`);
      try { await client.upload(key, path, artifact.bytes); }
      catch (error) {
        // The completion reply can be lost after R2 stored the object. The download decides.
        if (!await client.head(key)) throw error;
      }
    }
    await verify(artifact);
    log(`${platform} verified over ${artifact.archiveUrl}`);
  }
}

/** The installed updater's download: redirects refused, encoding and ranges checked, SHA-512 verified. */
export function updaterVerify(release) {
  return async artifact => {
    const { downloadDaemonRelease } = await import('../../apps/daemon/dist/updates/download.js');
    const here = `${process.platform}-${process.arch}`;
    const directory = await mkdtemp(join(tmpdir(), 'lucidity-archive-'));
    try {
      await downloadDaemonRelease({ ...release, platforms: [here], runtimeArchives: { [here]: artifact } },
        join(directory, 'archive.tgz'), { assembled: true });
    } finally { await rm(directory, { recursive: true, force: true }); }
  };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, flag, ...extra] = process.argv.slice(2);
  try {
    assert(directory && (flag === undefined || flag === '--publish') && !extra.length,
      'Usage: node scripts/daemon-archives/publish.mjs ASSEMBLED_RELEASE_DIRECTORY [--publish]');
    const read = async name => JSON.parse(await readFile(join(directory, name), 'utf8'));
    const release = await read('release.json');
    await publishArchives({ release, files: await read('artifacts.json'), client: r2FromEnv(),
      verify: updaterVerify(release), apply: flag === '--publish' });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
