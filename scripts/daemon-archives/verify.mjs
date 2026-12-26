// Downloads every public archive of a release and compares its SHA-512. It runs in
// .github/workflows/verify-daemon-archives.yml, where the connection is fast.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { resolve } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { PLATFORMS, archiveUrl } from './plan.mjs';

/** Ties a run to the exact declaration it checked. */
export const archivesDigest = archives => createHash('sha256').update(JSON.stringify(
  Object.entries(archives).sort(([a], [b]) => a.localeCompare(b))
    .map(([platform, { archiveUrl, bytes, integrity }]) => [platform, archiveUrl, bytes, integrity]))).digest('hex');

export const runTitle = (version, archives) => `Verify daemon archives ${version} ${archivesDigest(archives)}`;

export const verifyCommand = ({ version, runtimeArchives }) => 'gh workflow run verify-daemon-archives.yml'
  + ` -f version=${version} -f digest=${archivesDigest(runtimeArchives)} -f archives='${JSON.stringify(runtimeArchives)}'`;

async function download({ archiveUrl: url, bytes, integrity }, fetch) {
  const response = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(8 * 60_000),
    headers: { 'accept-encoding': 'identity' } });
  const encoding = response.headers.get('content-encoding') ?? 'identity';
  if (response.status !== 200 || encoding !== 'identity') {
    await response.body?.cancel();
    throw Error(`HTTP ${response.status}, encoding ${encoding}`);
  }
  const hash = createHash('sha512');
  let received = 0;
  for await (const chunk of response.body) { hash.update(chunk); received += chunk.length; }
  assert.equal(received, bytes, 'size differs from the declaration');
  assert.equal(`sha512-${hash.digest('base64')}`, integrity, 'SHA-512 differs from the declaration');
}

export async function verifyArchives({ version, digest, archives, fetch = globalThis.fetch, wait = sleep, attempts = 3, log = console.log }) {
  assert.equal(archivesDigest(archives), digest, 'The digest does not belong to these archives');
  assert(Object.keys(archives).length, 'No archives to verify');
  for (const [platform, artifact] of Object.entries(archives)) {
    assert(PLATFORMS.includes(platform), `Unknown platform ${platform}`);
    assert.equal(artifact.archiveUrl, archiveUrl(version, platform), `${platform} is not at the planned address`);
    for (let attempt = 1; ; attempt++) {
      try { await download(artifact, fetch); break; }
      catch (error) {
        if (attempt >= attempts) throw Error(`${artifact.archiveUrl}: ${error.message}`);
        await wait(5000 * attempt);
      }
    }
    log(`${platform} matches: ${artifact.bytes} bytes from ${artifact.archiveUrl}`);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const { VERSION, DIGEST, ARCHIVES } = process.env;
    assert(VERSION && DIGEST && ARCHIVES, 'Set VERSION, DIGEST and ARCHIVES');
    await verifyArchives({ version: VERSION, digest: DIGEST, archives: JSON.parse(ARCHIVES) });
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
