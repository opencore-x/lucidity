import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { assembleDaemonRelease } from './assembleRelease.js';

async function fixture(run: (root: string, config: any) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'daemon-release-')));
  try {
    const artifact = (content: string, archiveUrl: string) => ({ archiveUrl, bytes: Buffer.byteLength(content),
      integrity: `sha512-${createHash('sha512').update(content).digest('base64')}` });
    const release = { ...artifact('source', 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz'),
      version: '0.10.0', stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: ['darwin-arm64', 'win32-x64'] };
    const sourceArchive = join(root, 'source.tgz'); await writeFile(sourceArchive, 'source');
    const runtimes = await Promise.all(release.platforms.map(async platform => {
      const output = join(root, `${platform}.tgz`); await writeFile(output, platform);
      return { platform, release, output, artifact: artifact(platform, `https://updates.example.com/0.10.0/${platform}.tgz`) };
    }));
    await run(root, { release, sourceArchive, runtimes });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('release assembly binds a complete matrix and copies verified inputs for the catalog signer', () => fixture(async (root, config) => {
  const result = await assembleDaemonRelease(config, join(root, 'release'));
  assert.deepEqual(Object.keys(result.release.runtimeArchives!).sort(), [...config.release.platforms].sort());
  assert.deepEqual(JSON.parse(await readFile(join(result.directory, 'artifacts.json'), 'utf8')), result.artifacts);
  assert.deepEqual(JSON.parse(await readFile(join(result.directory, 'release.json'), 'utf8')), result.release);
  assert.equal(await readFile(result.artifacts['0.10.0:win32-x64']!, 'utf8'), 'win32-x64');
  await writeFile(config.runtimes[0].output, 'changed');
  assert.equal(await readFile(result.artifacts['0.10.0:darwin-arm64']!, 'utf8'), 'darwin-arm64');
  await assert.rejects(assembleDaemonRelease(config, result.directory), /EEXIST/);
  assert.equal(await readFile(result.artifacts['0.10.0']!, 'utf8'), 'source');
}));

test('release assembly rejects incomplete, duplicate and mismatched platform inputs', () => fixture(async (root, config) => {
  const output = join(root, 'release');
  await assert.rejects(assembleDaemonRelease({ ...config, runtimes: config.runtimes.slice(0, 1) }, output), /exactly one/);
  await assert.rejects(assembleDaemonRelease({ ...config, runtimes: [config.runtimes[0], config.runtimes[0]] }, output), /exactly one/);
  const mismatch = structuredClone(config); mismatch.runtimes[0].release = { ...mismatch.release, stateEpoch: 2 };
  await assert.rejects(assembleDaemonRelease(mismatch, output), /exact source/);
  const sameUrl = structuredClone(config); sameUrl.runtimes[1].artifact.archiveUrl = sameUrl.runtimes[0].artifact.archiveUrl;
  await assert.rejects(assembleDaemonRelease(sameUrl, output), /distinct/);
  await assert.rejects(stat(output), /ENOENT/);
}));

test('release assembly detects tampering, removes failed output and preserves original artifacts', () => fixture(async (root, config) => {
  const output = join(root, 'release');
  await writeFile(config.runtimes[1].output, 'WIN32-X64'); // Same size, different digest.
  await assert.rejects(assembleDaemonRelease(config, output), /integrity differs/);
  await assert.rejects(stat(output), /ENOENT/);
  assert.equal(await readFile(config.sourceArchive, 'utf8'), 'source');
  await writeFile(config.sourceArchive, 'short');
  await assert.rejects(assembleDaemonRelease(config, output), /size differs/);
  await assert.rejects(stat(output), /ENOENT/);
}));
