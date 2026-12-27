// node scripts/daemon-archives/publish.mjs ASSEMBLED_RELEASE_DIRECTORY [--publish]
// Uploads a release's runtime archives to R2 without replacing anything, then spot checks
// each public address. verify.mjs downloads the complete files elsewhere. Dry run without --publish.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { open, readFile, stat } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { MAX_BUCKET_BYTES, archiveKey, archiveUrl, size, total } from './plan.mjs';
import { r2FromEnv } from './r2.mjs';
import { verifyCommand } from './verify.mjs';

const EDGE_BYTES = 1024 * 1024;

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
    assert(!held.has(key) || held.get(key) === artifact.bytes && (await client.head(key))?.sha512 === artifact.integrity,
      `${key} already holds a different file. Published archives are never replaced`);
  const missing = archives.filter(({ key }) => !held.has(key));
  const after = total(objects) + missing.reduce((sum, { artifact }) => sum + artifact.bytes, 0);
  log(`bucket holds ${size(total(objects))}, ${size(after)} with this release`);
  assert(after <= MAX_BUCKET_BYTES, `The bucket would pass ${size(MAX_BUCKET_BYTES)}. Run cleanup.mjs before publishing`);
  if (!apply) return log(`Dry run. Would upload ${missing.length} of ${archives.length}. Add --publish.`);
  for (const { key, path, artifact, platform } of archives) {
    if (!held.has(key)) {
      log(`uploading ${key}`);
      try { await client.upload(key, path, artifact.bytes, artifact.integrity); }
      catch (error) {
        // The completion reply can be lost after R2 stored this very object.
        const stored = await client.head(key);
        if (stored?.bytes !== artifact.bytes || stored.sha512 !== artifact.integrity) throw error;
      }
    }
    await verify(artifact, path);
    log(`${platform} answers at ${artifact.archiveUrl}`);
  }
  log(`Uploaded and spot checked. The catalog cannot be signed until the complete files pass:\n  ${verifyCommand(release)}`);
}

/** The public address answers directly, with the declared size and the local file's first
 * and last MiB. Downloading everything over a home connection takes most of an hour. */
export async function checkPublicEdges(artifact, path, { fetch = globalThis.fetch, wait = sleep, attempts = 4 } = {}) {
  const { archiveUrl: url, bytes } = artifact;
  const length = Math.min(EDGE_BYTES, bytes);
  const file = await open(path, 'r');
  try {
    for (const start of new Set([0, bytes - length])) {
      const range = `${start}-${start + length - 1}`;
      const expected = Buffer.alloc(length);
      await file.read(expected, 0, length, start);
      for (let attempt = 1; ; attempt++) {
        try {
          const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(5 * 60_000),
            headers: { range: `bytes=${range}`, 'accept-encoding': 'identity' } });
          const encoding = response.headers.get('content-encoding') ?? 'identity';
          if (response.status !== 206 || encoding !== 'identity' || response.headers.get('content-range') !== `bytes ${range}/${bytes}`) {
            await response.body?.cancel();
            throw Error(`HTTP ${response.status}, encoding ${encoding}, range ${response.headers.get('content-range')}`);
          }
          assert(expected.equals(Buffer.from(await response.arrayBuffer())), 'different bytes');
          break;
        } catch (error) {
          if (attempt >= attempts) throw Error(`${url} bytes ${range}: ${error.message}`);
          await wait(2000 * attempt);
        }
      }
    }
  } finally { await file.close(); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [directory, flag, ...extra] = process.argv.slice(2);
  try {
    assert(directory && (flag === undefined || flag === '--publish') && !extra.length,
      'Usage: node scripts/daemon-archives/publish.mjs ASSEMBLED_RELEASE_DIRECTORY [--publish]');
    const read = async name => JSON.parse(await readFile(join(directory, name), 'utf8'));
    const release = await read('release.json');
    await publishArchives({ release, files: await read('artifacts.json'), client: r2FromEnv(),
      verify: checkPublicEdges, apply: flag === '--publish' });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
