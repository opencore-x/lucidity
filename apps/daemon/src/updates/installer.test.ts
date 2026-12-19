import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, mkdir, writeFile, readFile, readdir, rm, symlink, access, cp } from 'node:fs/promises';
import { existsSync, realpathSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { create } from 'tar';
import type { DaemonRelease } from '@lucidity/shared';
import { prepareDaemonRuntime, preparedDaemonRuntime, prepareReleaseBuild } from './installer.js';

// npm's public executable entry, resolved without loading its implementation.
const npmCandidates = [process.env['TEST_NPM_CLI'], process.env['npm_execpath'], ...(process.env['PATH'] ?? '').split(delimiter)
  .map((directory) => join(directory, process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : 'npm'))];
const npmCli = npmCandidates.filter((path): path is string => !!path && existsSync(path)).map((path) => realpathSync(path)).find((path) => path.endsWith('npm-cli.js'));
if (!npmCli) throw new Error('Set TEST_NPM_CLI to the installed npm CLI entry to run installer acceptance tests');

async function fixture(run: (fixture: {
  directory: string; packageRoot: string; store: string;
  pack: (prefix?: string, assembled?: boolean) => Promise<{ release: DaemonRelease; fetch: typeof fetch }>;
  edit: (path: string, change: (json: any) => any) => Promise<void>;
}) => Promise<void>) {
  const directory = realpathSync(await mkdtemp(join(tmpdir(), 'lucidity-runtime-install-')));
  const packageRoot = join(directory, 'package');
  const store = join(directory, 'runtimes');
  const version = '0.10.0';
  const dependencies = { '@lucidity/shared': 'file:vendor/shared' };
  const manifest = { name: '@opencorelabs/lucidity', version, type: 'module', dependencies,
    lucidityUpdate: { protocol: 1, stateEpoch: 1 }, scripts: { install: 'node -e "require(\'fs\').writeFileSync(\'script-ran\',\'bad\')"' } };
  await mkdir(join(packageRoot, 'vendor/shared'), { recursive: true });
  await mkdir(join(packageRoot, 'bin')); await mkdir(join(packageRoot, 'dist'));
  await writeFile(join(packageRoot, 'bin/lucidity.js'), 'throw new Error("installer must not execute the CLI");');
  await writeFile(join(packageRoot, 'dist/updateService.js'), 'throw Error("must not execute");');
  await writeFile(join(packageRoot, 'dist/index.js'), 'throw new Error("installer must not start the daemon");');
  await writeFile(join(packageRoot, 'package.json'), JSON.stringify(manifest));
  await writeFile(join(packageRoot, 'vendor/shared/package.json'), JSON.stringify({ name: '@lucidity/shared', version: '1.0.0', scripts: manifest.scripts }));
  await writeFile(join(packageRoot, 'npm-shrinkwrap.json'), JSON.stringify({ name: manifest.name, version, lockfileVersion: 3, requires: true,
    packages: { '': { name: manifest.name, version, dependencies }, 'node_modules/@lucidity/shared': { resolved: 'vendor/shared', link: true },
      'vendor/shared': { name: '@lucidity/shared', version: '1.0.0' } } }));
  try {
    await run({ directory, packageRoot, store,
      async edit(path, change) { const target = join(packageRoot, path); await writeFile(target, JSON.stringify(change(JSON.parse(await readFile(target, 'utf8'))))); },
      async pack(prefix, assembled = true) {
        if (assembled) {
          await mkdir(join(packageRoot, 'node_modules/@lucidity'), { recursive: true });
          await cp(join(packageRoot, 'vendor/shared'), join(packageRoot, 'node_modules/@lucidity/shared'), { recursive: true });
          await writeFile(join(packageRoot, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version, platform: `${process.platform}-${process.arch}` }));
        }
        const archive = join(directory, 'package.tgz');
        await create({ file: archive, cwd: directory, gzip: true, portable: true, ...(prefix ? { prefix } : {}) }, ['package']);
        const bytes = await readFile(archive);
        const release: DaemonRelease = { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
          integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, bytes: bytes.length,
          platforms: [`${process.platform}-${process.arch}` as DaemonRelease['platforms'][number]], nodeMinimum: '22.13.0', stateEpoch: 1, updateProtocol: 1 };
        if (assembled) release.runtimeArchives = { [`${process.platform}-${process.arch}`]: {
          archiveUrl: `https://updates.example.com/${version}.tgz`, bytes: bytes.length, integrity: release.integrity,
        } };
        return { release, fetch: (async () => new Response(bytes)) as typeof fetch };
      },
    });
  } finally { await rm(directory, { recursive: true, force: true }); }
}

test('complete managed archive installs without npm, hooks or starting the daemon', () => fixture(async ({ store, pack }) => {
  const artifact = await pack();
  await mkdir(join(store, artifact.release.version), { recursive: true }); // Interrupted reservation, no installed files.
  const runtime = await prepareDaemonRuntime(artifact.release, store, { npmCli: '/missing/npm-cli.js', fetch: artifact.fetch });
  assert.equal(runtime.cwd, join(store, artifact.release.version, 'runtime'));
  assert.deepEqual(await preparedDaemonRuntime(store, artifact.release), runtime);
  await access(join(runtime.cwd, 'node_modules/@lucidity/shared/package.json'));
  await assert.rejects(access(join(runtime.cwd, 'script-ran')));
  await assert.rejects(access(join(runtime.cwd, 'vendor/shared/script-ran')));
  const receipt = await readFile(join(runtime.cwd, '.lucidity-release.json'), 'utf8');
  assert.deepEqual(await prepareDaemonRuntime(artifact.release, store, { npmCli, fetch: async () => { throw new Error('reuse must not download'); } }), runtime);
  assert.equal(await readFile(join(runtime.cwd, '.lucidity-release.json'), 'utf8'), receipt);
  assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), ['0.10.0']);
  await assert.rejects(preparedDaemonRuntime(store, { ...artifact.release, bytes: artifact.release.bytes + 1 }), /differs/);
}));

test('managed preparation resumes a truncated runtime before extracting the verified archive', () => fixture(async ({ directory, store, pack }) => {
  const { release } = await pack();
  const bytes = await readFile(join(directory, 'package.tgz'));
  const offset = Math.floor(bytes.length / 2);
  const ranges: (string | null)[] = [];
  const runtime = await prepareDaemonRuntime(release, store, { npmCli: '/missing/npm-cli.js', fetch: async (_, init) => {
    assert.equal(existsSync(join(store, release.version)), false);
    ranges.push(new Headers(init?.headers).get('Range'));
    if (ranges.length === 1) return new Response(bytes.subarray(0, offset));
    return new Response(bytes.subarray(offset), { status: 206,
      headers: { 'Content-Range': `bytes ${offset}-${bytes.length - 1}/${bytes.length}` } });
  } });
  assert.deepEqual(ranges, [null, `bytes=${offset}-`]);
  assert.deepEqual(await preparedDaemonRuntime(store, release), runtime);
  assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), [release.version]);
}));

test('corrupt download never creates a runtime slot', () => fixture(async ({ store, pack }) => {
  const artifact = await pack();
  await assert.rejects(prepareDaemonRuntime({ ...artifact.release, runtimeArchives: { [`${process.platform}-${process.arch}`]: { ...Object.values(artifact.release.runtimeArchives!)[0]!, integrity: `sha512-${Buffer.alloc(64).toString('base64')}` } } }, store,
    { npmCli, fetch: artifact.fetch }), /integrity/);
  assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
}));

for (const kind of ['managed', 'development'] as const) test(`${kind} publication cannot expose an incomplete slot after interruption`, () => fixture(async f => {
  const artifact = await f.pack(undefined, kind === 'managed');
  const root = kind === 'managed' ? f.store : join(f.directory, 'installations');
  const packagePath = kind === 'managed' ? 'runtime' : 'node_modules/@opencorelabs/lucidity';
  const archive = join(f.directory, 'package.tgz');
  const name = kind === 'managed' ? artifact.release.version : `${artifact.release.version}-dev-${createHash('sha256').update(await readFile(archive)).digest('hex').slice(0, 16)}`;
  const destination = join(root, name);
  // Kill a real installer immediately if it creates a final empty reservation.
  // Atomic publication never creates that reservation; interruption leaves staging only.
  const script = `import fs from 'node:fs/promises'; import {syncBuiltinESMExports} from 'node:module';
    const mkdir = fs.mkdir; fs.mkdir = async (path, options) => {
      const result = await mkdir(path, options); if (path === ${JSON.stringify(destination)}) process.exit(75); return result;
    }; syncBuiltinESMExports();
    const {prepareDaemonRuntime, prepareDevelopmentRuntime} = await import(${JSON.stringify(new URL('./installer.ts', import.meta.url).href)});
    const options = {npmCli: ${JSON.stringify(npmCli)}, fetch: async () => new Response(await fs.readFile(${JSON.stringify(archive)}))};
    ${kind === 'managed'
      ? `await prepareDaemonRuntime(${JSON.stringify(artifact.release)}, ${JSON.stringify(root)}, options);`
      : `await prepareDevelopmentRuntime(${JSON.stringify(archive)}, ${JSON.stringify(artifact.release.version)}, ${JSON.stringify(root)}, options);`}`;
  try { await promisify(execFile)(process.execPath, ['--import', 'tsx', '--input-type=module', '-e', script]); }
  catch (error) { if ((error as { code?: number }).code !== 75) throw error; }
  if (existsSync(destination)) for (const file of ['dist/index.js', 'bin/lucidity.js', '.lucidity-release.json'])
    assert.ok(existsSync(join(destination, packagePath, file)), 'A crash must leave either staging or a complete final slot');
}));

test('missing lock, unmanaged entry, wrong package and unsupported dependency origins fail before npm runs', async () => {
  for (const mutation of ['missing_lock', 'unmanaged', 'identity', 'remote', 'unlocked', 'escaping_link', 'git_shorthand']) await fixture(async ({ packageRoot, store, pack, edit }) => {
    if (mutation === 'missing_lock') await rm(join(packageRoot, 'npm-shrinkwrap.json'));
    else if (mutation === 'unmanaged') await edit('package.json', (value) => ({ ...value, lucidityUpdate: undefined }));
    else if (mutation === 'identity') await edit('package.json', (value) => ({ ...value, name: '@example/other' }));
    else if (mutation === 'git_shorthand') {
      await edit('package.json', (value) => ({ ...value, dependencies: { '@lucidity/shared': 'example/repo' } }));
      await edit('npm-shrinkwrap.json', (value) => { value.packages[''].dependencies = { '@lucidity/shared': 'example/repo' }; return value; });
    } else await edit('npm-shrinkwrap.json', (value) => {
      value.packages['node_modules/test'] = mutation === 'escaping_link' ? { link: true, resolved: '../outside' } :
        { version: '1.0.0', resolved: mutation === 'remote' ? 'https://example.com/test.tgz' : 'https://registry.npmjs.org/test/-/test-1.0.0.tgz',
          ...(mutation === 'unlocked' ? {} : { integrity: `sha512-${Buffer.alloc(64).toString('base64')}` }) };
      return value;
    });
    const artifact = await pack();
    // A non-existent npm CLI would fail differently if validation allowed execution.
    await assert.rejects(prepareDaemonRuntime(artifact.release, store, { npmCli: join(packageRoot, 'no-npm.js'), fetch: artifact.fetch }),
      /npm-shrinkwrap|managed update|identity|download origin|locked SHA-512|vendored runtime links|Dependency specifier/);
    assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
  });
});

test('archive links and parent traversal cannot write outside the staging directory', async () => {
  for (const unsafe of ['link', 'traversal']) await fixture(async ({ packageRoot, directory, store, pack }) => {
    const outside = join(directory, 'outside');
    await writeFile(outside, 'preserve');
    if (unsafe === 'link') await symlink(outside, join(packageRoot, 'escape'));
    const artifact = await pack(unsafe === 'traversal' ? '../escape' : undefined);
    await assert.rejects(prepareDaemonRuntime(artifact.release, store, { npmCli, fetch: artifact.fetch }), /unsafe/);
    assert.equal(await readFile(outside, 'utf8'), 'preserve');
    assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
  });
});

test('cancelled preparation leaves no partial installation', () => fixture(async ({ store, pack }) => {
  const artifact = await pack();
  await assert.rejects(prepareDaemonRuntime(artifact.release, store, { npmCli, fetch: artifact.fetch, signal: AbortSignal.abort() }));
  assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
}));

test('development refresh uses the same locked installer and reuses identical local artifacts', () => fixture(async ({ directory, edit, pack }) => {
  await edit('package.json', value => { delete value.lucidityUpdate; return value; });
  await pack(undefined, false);
  const { prepareDevelopmentRuntime } = await import('./installer.js');
  const store = join(directory, 'installations'), archive = join(directory, 'package.tgz');
  const first = await prepareDevelopmentRuntime(archive, '0.10.0', store, { npmCli });
  assert.match(first.name, /^0\.10\.0-dev-[a-f0-9]{16}$/);
  assert.equal(first.cwd, join(store, first.name, 'node_modules/@opencorelabs/lucidity'));
  assert.deepEqual(await prepareDevelopmentRuntime(archive, '0.10.0', store, { npmCli: '/not-needed/npm.js' }), first);
  assert.deepEqual((await readdir(store)).filter(n => !n.startsWith('.')), [first.name]);
  await assert.rejects(access(join(first.cwd, 'script-ran')));
}));

test('release build resolves locked dependencies only on the build machine and preserves the exact declaration', () => fixture(async ({ directory, pack }) => {
  const { release } = await pack(undefined, false);
  const archive = join(directory, 'package.tgz'), store = join(directory, 'installations');
  const built = await prepareReleaseBuild(archive, release, store, { npmCli });
  assert.match(built.name, /^0\.10\.0-build-[a-f0-9]{16}$/);
  assert.deepEqual(JSON.parse(await readFile(join(built.cwd, '.lucidity-release.json'), 'utf8')), release);
  await access(join(built.cwd, 'node_modules/@lucidity/shared/package.json'));
  await assert.rejects(access(join(built.cwd, 'script-ran')));
  await assert.rejects(access(join(built.cwd, 'vendor/shared/script-ran')));
  assert.deepEqual(await prepareReleaseBuild(archive, release, store, { npmCli: '/missing/npm-cli.js' }), built);
  await assert.rejects(prepareReleaseBuild(archive, { ...release, stateEpoch: 2 }, store, { npmCli }), /differs/);
}));

for (const fault of ['integrity', 'size', 'platform', 'assembled', 'contract'] as const)
  test(`release build rejects ${fault} before npm execution`, () => fixture(async ({ directory, edit, pack }) => {
    if (fault === 'contract') await edit('package.json', value => { delete value.lucidityUpdate; return value; });
    const { release } = await pack(undefined, false);
    if (fault === 'integrity') release.integrity = `sha512-${Buffer.alloc(64).toString('base64')}`;
    if (fault === 'size') release.bytes++;
    if (fault === 'platform') release.platforms = [process.platform === 'win32' ? 'darwin-arm64' : 'win32-x64'];
    if (fault === 'assembled') release.runtimeArchives = { [release.platforms[0]!]: {
      archiveUrl: 'https://updates.example.com/runtime.tgz', integrity: release.integrity, bytes: release.bytes,
    } };
    const store = join(directory, 'installations');
    await assert.rejects(prepareReleaseBuild(join(directory, 'package.tgz'), release, store,
      { npmCli: join(directory, 'must-not-run.js') }), /integrity differs|release size|declared target|source declaration|managed update contract/);
    if (existsSync(store)) assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
  }));

test('managed releases without a platform archive fail without fetching npm', () => fixture(async ({ store, pack }) => {
  const { release } = await pack();
  delete release.runtimeArchives;
  let requests = 0;
  await assert.rejects(prepareDaemonRuntime(release, store, { npmCli: '/missing/npm.js', fetch: async () => {
    requests++; throw Error('must not download');
  } }), /no complete runtime archive/);
  assert.equal(requests, 0);
  assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
}));

for (const fault of ['platform', 'dependency', 'dependency-version', 'entry', 'configuration', 'link'])
  test(`complete archive rejects ${fault} without publishing or falling back to npm`, () => fixture(async ({ directory, packageRoot, store, pack }) => {
    const { release } = await pack();
    if (fault === 'platform') await writeFile(join(packageRoot, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version: release.version, platform: 'wrong' }));
    if (fault === 'dependency') await rm(join(packageRoot, 'node_modules/@lucidity/shared'), { recursive: true });
    if (fault === 'dependency-version') {
      const lockPath = join(packageRoot, 'npm-shrinkwrap.json');
      const lock = JSON.parse(await readFile(lockPath, 'utf8'));
      lock.packages['node_modules/@lucidity/shared'].version = '2.0.0';
      await writeFile(lockPath, JSON.stringify(lock));
    }
    if (fault === 'entry') await rm(join(packageRoot, 'dist/updateService.js'));
    if (fault === 'configuration') await writeFile(join(packageRoot, 'node_modules/@lucidity/shared/.npmrc'), 'proxy=secret');
    if (fault === 'link') await symlink(join(directory, 'outside'), join(packageRoot, 'node_modules/escape'));
    const archive = join(directory, 'bad.tgz');
    await create({ file: archive, cwd: directory, gzip: true, portable: true }, ['package']);
    const bytes = await readFile(archive), target = Object.values(release.runtimeArchives!)[0]!;
    target.bytes = bytes.length; target.integrity = `sha512-${createHash('sha512').update(bytes).digest('base64')}`;
    let requests = 0;
    await assert.rejects(prepareDaemonRuntime(release, store, { npmCli: '/missing/npm.js', fetch: async (url, options) => {
      assert.equal(String(url), target.archiveUrl); assert.equal(options?.redirect, 'error');
      assert.equal(options?.credentials, 'omit'); requests++;
      return new Response(bytes);
    } }), /platform|missing|version differs|ENOENT|unsafe/);
    assert.equal(requests, 1);
    assert.deepEqual((await readdir(store)).filter(name => name !== '.maintenance'), []);
  }));
