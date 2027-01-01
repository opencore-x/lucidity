import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { lstat, readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { DESKTOP_RELEASE_REPO } from '../../apps/desktop/scripts/installer-config.mjs';

export const repo = DESKTOP_RELEASE_REPO;
export const tester = 'windows-tester';
export const feed = 'tester-win32-x64.yml';

export async function smallFile(path) {
  const stat = await lstat(path);
  assert(stat.isFile() && stat.size > 0 && stat.size <= 131072, 'Invalid release metadata file');
  return readFile(path, 'utf8');
}

export async function identity(path) {
  const stat = await lstat(path);
  assert(stat.isFile() && stat.size > 0, 'Expected a regular release asset');
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return { size: stat.size, digest: 'sha256:' + hash.digest('hex') };
}

// Use the original private build receipts to check the exact public files, even
// when the unpacked native build directories have already been reclaimed.
export async function candidate({ directory, receipts, windows, version, commit, tree }) {
  const { verifyInstaller } = await import('../../apps/desktop/scripts/release-assets.mjs');
  const tag = windows ? tester : 'desktop-v' + version;
  const manifest = windows ? 'tester-' + version + '.json' : 'downloads.json';
  const sums = windows ? 'SHA512SUMS-' + version : 'SHA512SUMS';
  const targets = windows ? ['windows-x64'] : ['macos-arm64', 'macos-x64'];
  assert.equal(receipts.length, targets.length);
  const assets = [], downloads = [], clients = [];
  for (const receipt of receipts) {
    const release = await verifyInstaller(directory, { receipt, allowUnsignedTest: windows });
    const { platform, arch, releaseId, protocols, signing, channel, daemonSetupSha256, electronVersion } = release.artifact;
    assert.equal(platform + '-' + arch, targets[clients.length], 'Wrong platform or receipt order');
    assert.equal(signing, windows ? 'test-only' : 'distribution');
    assert.equal(channel, windows ? tester : undefined);
    assert(daemonSetupSha256, 'Missing bundled daemon');
    for (const [key, value] of Object.entries({ version, commit, tree })) assert.equal(release.artifact[key], value, 'Wrong ' + key);
    if (clients.length) {
      assert.deepEqual(protocols, clients[0].protocols);
      assert.equal(electronVersion, clients[0].electronVersion);
    }
    clients.push(release.artifact);
    const url = `https://github.com/${repo}/releases/download/${tag}/${release.installer}`;
    downloads.push({ releaseId, platform, arch, url });
    for (const { path: name, sha512, size } of release.files) assets.push({ name, sha512, size });
  }
  if (!windows) assets.sort((a,b) => a.name.localeCompare(b.name));
  const common = { schema: 1, tag, version, commit, tree, assets };
  const expected = windows
    ? { ...common, channel: tester, prerelease: true, releaseId: downloads[0].releaseId, url: downloads[0].url }
    : { ...common, protocols: clients[0].protocols, electronVersion: clients[0].electronVersion, downloads };
  assert.deepEqual(JSON.parse(await smallFile(join(directory, manifest))), expected, 'Public manifest differs from receipts');
  assert.equal(await smallFile(join(directory, sums)), assets.map(({ name, sha512 }) =>
    Buffer.from(sha512, 'base64').toString('hex') + '  ' + name + '\n').join(''), 'Invalid checksum file');
  const names = [...assets.map(a => a.name), manifest, sums];
  assert.deepEqual((await readdir(directory)).sort(), names.sort(), 'Unexpected files in release directory');
  const files = [];
  for (const name of names) {
    const path = join(directory, name);
    files.push({ path, name, ...await identity(path) });
  }
  return { tag, version, commit, clients, files: files.sort((a,b) => b.size - a.size) };
}

export function checkCatalog(catalog, clients, version) {
  assert(catalog.schema === 2 && !catalog.distributionPaused && !catalog.withdrawnVersions.includes(version),
    'Catalog has paused or withdrawn this release');
  const daemon = catalog.daemons.find(d => d.artifact.version === version);
  for (const { releaseId, platform, arch, version: desktop, protocols } of clients) {
    const entry = catalog.clients.find(c => c.id === releaseId);
    assert(entry?.supported && entry.platform === platform && entry.appVersion === desktop &&
      entry.recommendedDaemon === version, 'Missing or unsupported release ' + releaseId);
    assert.deepEqual(entry.protocols, protocols);
    const target = (platform === 'macos' ? 'darwin-' : 'win32-') + arch;
    assert(daemon?.artifact.runtimeArchives?.[target], 'Missing runtime ' + target);
  }
}
