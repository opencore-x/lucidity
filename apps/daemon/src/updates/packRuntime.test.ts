import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath, chmod, stat, readdir } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { DaemonRelease } from '@lucidity/shared';
import { packDaemonRuntime } from './packRuntime.js';
import { prepareDaemonRuntime } from './installer.js';

async function fixture(run: (root: string, bundle: { directory: string; manifestSha256: string }, release: DaemonRelease) => Promise<void>) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'lucidity-complete-runtime-')));
  try {
    const release: DaemonRelease = { version: '0.10.0', stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0',
      platforms: [`${process.platform}-${process.arch}` as DaemonRelease['platforms'][number]],
      archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.10.0.tgz', bytes: 1,
      integrity: `sha512-${Buffer.alloc(64).toString('base64')}` };
    const directory = join(root, 'bundle'), name = '@opencorelabs/lucidity', version = release.version;
    const dependencies = { fixture: '1.0.0' };
    const contents: Record<string, string> = {
      'lucidity/package.json': JSON.stringify({ name, version, type: 'module', dependencies, lucidityUpdate: { protocol: 1, stateEpoch: 1 } }),
      'lucidity/npm-shrinkwrap.json': JSON.stringify({ name, version, lockfileVersion: 3, packages: {
        '': { name, version, dependencies }, 'node_modules/fixture': { version: '1.0.0',
          resolved: 'https://registry.npmjs.org/fixture/-/fixture-1.0.0.tgz', integrity: release.integrity },
      } }),
      'lucidity/.lucidity-release.json': JSON.stringify(release),
      'lucidity/bin/lucidity.js': 'throw Error("Do not start daemon");',
      'lucidity/dist/index.js': 'throw Error("Do not start daemon");',
      'lucidity/dist/updateService.js': 'throw Error("Do not start supervisor");',
      'lucidity/node_modules/fixture/package.json': JSON.stringify({ name: 'fixture', version: '1.0.0', main: 'index.cjs' }),
      'lucidity/node_modules/fixture/index.cjs': 'module.exports = 42;',
      'lucidity/dist/probe.cjs': 'console.log(require("fixture"));',
      'node': 'Node is retained by bootstrap, not copied into a daemon update.',
    };
    const files: Record<string, string> = {};
    for (const [file, content] of Object.entries(contents)) {
      const path = join(directory, file); await mkdir(dirname(path), { recursive: true, mode: 0o700 });
      await writeFile(path, content, { mode: 0o600 });
      files[file] = createHash('sha256').update(content).digest('hex');
    }
    await chmod(join(directory, 'lucidity/bin/lucidity.js'), 0o700);
    const manifest = JSON.stringify({ schema: 1, platform: `${process.platform}-${process.arch}`, bootstrap: { release }, files });
    await writeFile(join(directory, 'manifest.json'), manifest, { mode: 0o600 });
    await run(root, { directory, manifestSha256: createHash('sha256').update(manifest).digest('hex') }, release);
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('packaged dependencies install and execute with one approved download and no npm', () => fixture(async (root, bundle, release) => {
  const url = 'https://updates.example.com/daemon/0.10.0.tgz';
  const first = await packDaemonRuntime(bundle, release, url, join(root, 'first.tgz'));
  const second = await packDaemonRuntime(bundle, release, url, join(root, 'second.tgz'));
  assert.deepEqual(first.artifact, second.artifact);
  const bytes = await readFile(first.output);
  const complete = { ...release, runtimeArchives: { [first.platform]: first.artifact } };
  let requests = 0;
  const installed = await prepareDaemonRuntime(complete, join(root, 'runtimes'), {
    npmCli: join(root, 'absent-npm.js'), fetch: async input => {
      assert.equal(String(input), url); requests++; return new Response(bytes);
    },
  });
  assert.equal(requests, 1);
  const result = await promisify(execFile)(process.execPath, [join(installed.cwd, 'dist/probe.cjs')]);
  assert.equal(result.stdout.trim(), '42');
  if (process.platform !== 'win32') assert.ok((await stat(join(installed.cwd, 'bin/lucidity.js'))).mode & 0o100);
  await assert.rejects(stat(join(installed.cwd, 'node')));
  await assert.rejects(packDaemonRuntime(bundle, release, url, first.output), /EEXIST/);
  assert.deepEqual(await readFile(first.output), bytes);
  assert.equal((await readdir(root)).some(name => name.startsWith('.pack-runtime-')), false);
}));

test('packaging refuses tampered payloads and unsafe output or download locations', () => fixture(async (root, bundle, release) => {
  const output = join(root, 'runtime.tgz'), url = 'https://updates.example.com/runtime.tgz';
  await assert.rejects(packDaemonRuntime(bundle, release, release.archiveUrl, output), /outside npm/);
  await assert.rejects(packDaemonRuntime(bundle, release, url, join(bundle.directory, 'runtime.tgz')), /outside the verified bundle/);
  await writeFile(join(bundle.directory, 'lucidity/node_modules/fixture/index.cjs'), 'changed', { mode: 0o600 });
  await assert.rejects(packDaemonRuntime(bundle, release, url, output), /verification/);
  await assert.rejects(stat(output), /ENOENT/);
  assert.equal((await readdir(root)).some(name => name.startsWith('.pack-runtime-')), false);
}));
