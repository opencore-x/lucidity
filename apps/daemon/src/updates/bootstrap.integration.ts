import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, writeFile, readFile, rm, access, copyFile, symlink, readdir, rename, cp, chmod, stat, realpath } from 'node:fs/promises';
import { constants, existsSync, realpathSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { join, delimiter } from 'node:path';
import { tmpdir } from 'node:os';
import { spawnSync } from 'node:child_process';
import { createHash, generateKeyPairSync, sign, randomUUID } from 'node:crypto';
import { create } from 'tar';
import type { DaemonRelease, ReleaseCatalog } from '@lucidity/shared';
import { prepareUpdateBootstrap, assertBootstrapRuntime } from './bootstrap.js';
import { prepareDaemonRuntime } from './installer.js';
import { UpdateBootstrapSchema } from './bootstrapConfig.js';
import { UpdateJournal } from './journal.js';
import { upgradeBootstrap, rollbackBootstrap, assertPreparedBootstrap, prepareBootstrapUpgrade, bootstrapUpgradeOperations } from './bootstrapUpgrade.js';
import { updateServicePlan } from './servicePlan.js';
import { DaemonLease } from '../daemonLease.js';
import { linuxBootstrapService } from './linuxBootstrapService.js';
import { windowsBootstrapReplacement, windowsBootstrapMigration } from './windowsBootstrapReplacement.js';
import { openReplacementHelper } from './replacementHelper.js';
import { privateControlFixture } from './__fixtures__/privateControlDirectory.js';
import type { windowsTaskRegistration, WindowsTaskState } from './windowsTaskRegistration.js';

const platform = `${process.platform}-${process.arch}` as DaemonRelease['platforms'][number];
// npm's public executable entry, resolved without loading its implementation.
const npmCandidates = [process.env['TEST_NPM_CLI'], process.env['npm_execpath'], ...(process.env['PATH'] ?? '').split(delimiter)
  .map((directory) => join(directory, process.platform === 'win32' ? 'node_modules/npm/bin/npm-cli.js' : 'npm'))];
const npmCli = npmCandidates.filter((path): path is string => !!path && existsSync(path)).map((path) => realpathSync(path)).find((path) => path.endsWith('npm-cli.js'));
if (!npmCli) throw new Error('Set TEST_NPM_CLI to the installed npm CLI entry to run bootstrap acceptance tests');

async function fixture(run: (data: {
  config: ReturnType<typeof UpdateBootstrapSchema.parse>; catalog: ReleaseCatalog;
  fetch: typeof fetch; calls: string[];
  publish(version: string): Promise<DaemonRelease>;
  bundle(): Promise<{ directory: string; manifestSha256: string }>;
}) => Promise<void>, supervisor?: string) {
  const root = realpathSync(await mkdtemp(join(tmpdir(), 'lucidity-bootstrap-')));
  try {
    const pkg = join(root, 'package');
    await mkdir(join(pkg, 'dist'), { recursive: true }); await mkdir(join(pkg, 'bin'));
    const manifest = { name: '@opencorelabs/lucidity', version: supervisor ? '0.19.0' : '0.10.0',
      type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } };
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
    await writeFile(join(pkg, 'npm-shrinkwrap.json'), JSON.stringify({ name: manifest.name, version: manifest.version,
      lockfileVersion: 3, packages: { '': { name: manifest.name, version: manifest.version } } }));
    for (const file of ['bin/lucidity.js', 'dist/index.js', 'dist/updateService.js']) {
      const contents = file === 'dist/updateService.js' && supervisor
        ? supervisor : 'throw new Error("bootstrap must never execute this");';
      await writeFile(join(pkg, file), contents);
    }
    await writeFile(join(pkg, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version: manifest.version, platform }));
    const archive = join(root, 'runtime.tgz');
    await create({ cwd: root, file: archive, gzip: true, portable: true }, ['package']);
    const bytes = await readFile(archive), pair = generateKeyPairSync('ed25519');
    const config = UpdateBootstrapSchema.parse({ schema: 1, directory: join(root, 'managed'),
      npmCli, channel: 'stable', feedUrl: 'https://updates.example.com/stable.json',
      keys: { test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() },
      release: { version: manifest.version, stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: [`${process.platform}-${process.arch}`],
        archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${manifest.version}.tgz`,
        bytes: bytes.length, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
        runtimeArchives: { [platform]: { archiveUrl: `https://updates.example.com/${manifest.version}.tgz`, bytes: bytes.length,
          integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` } } } });
    const catalog: ReleaseCatalog = { schema: 2, channel: 'stable', sequence: 1, issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), minimumVersion: manifest.version, withdrawnVersions: [],
      distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'test' }, clients: [],
      daemons: [{ artifact: config.release, clientProtocols: [1], serverProtocols: [1], features: [] }] };
    const calls: string[] = [];
    const archives = new Map([[config.release.runtimeArchives![platform]!.archiveUrl, bytes]]);
    const publish = async (version: string) => {
      const next = { ...manifest, version };
      await writeFile(join(pkg, 'package.json'), JSON.stringify(next));
      await writeFile(join(pkg, 'npm-shrinkwrap.json'), JSON.stringify({ name: next.name, version,
        lockfileVersion: 3, packages: { '': { name: next.name, version } } }));
      await writeFile(join(pkg, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version, platform }));
      await create({ cwd: root, file: archive, gzip: true, portable: true }, ['package']);
      const data = await readFile(archive);
      const release = { ...config.release, version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
        bytes: data.length, integrity: `sha512-${createHash('sha512').update(data).digest('base64')}`,
        runtimeArchives: { [platform]: { archiveUrl: `https://updates.example.com/${version}.tgz`, bytes: data.length,
          integrity: `sha512-${createHash('sha512').update(data).digest('base64')}` } } };
      archives.set(release.runtimeArchives[platform]!.archiveUrl, data);
      catalog.sequence++;
      catalog.daemons.push({ artifact: release, clientProtocols: [1], serverProtocols: [1], features: [] });
      return release;
    };
    const fetch = (async (input: any) => {
      const url = String(input); calls.push(url);
      if (archives.has(url)) return new Response(archives.get(url));
      assert.equal(url, config.feedUrl);
      const payload = Buffer.from(JSON.stringify(catalog));
      return new Response(JSON.stringify({ keyId: 'test', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') }));
    }) as typeof globalThis.fetch;
    const bundle = async () => {
      const directory = join(root, 'bundle'), runtime = join(directory, 'lucidity');
      await cp(pkg, runtime, { recursive: true });
      await writeFile(join(runtime, '.lucidity-release.json'), JSON.stringify(config.release));
      await mkdir(join(runtime, 'node_modules/fixture'), { recursive: true });
      await writeFile(join(runtime, 'node_modules/fixture/index.js'), 'export default 42;');
      await chmod(join(runtime, 'bin/lucidity.js'), 0o700);
      const files: Record<string, string> = {};
      const inventory = async (dir: string, prefix: string) => {
        for (const entry of await readdir(dir, { withFileTypes: true })) {
          if (entry.isDirectory()) await inventory(join(dir, entry.name), `${prefix}${entry.name}/`);
          else files[`${prefix}${entry.name}`] = createHash('sha256').update(await readFile(join(dir, entry.name))).digest('hex');
        }
      };
      await inventory(runtime, 'lucidity/');
      if (supervisor) {
        const node = join(directory, 'node.exe');
        await copyFile(process.execPath, node);
        files['node.exe'] = createHash('sha256').update(await readFile(node)).digest('hex');
      }
      const manifest = JSON.stringify({ schema: 1, platform: `${process.platform}-${process.arch}`,
        bootstrap: { release: config.release }, files });
      await writeFile(join(directory, 'manifest.json'), manifest);
      // Any accidental npm invocation fails, even when it does not use the injected fetch.
      config.npmCli = join(root, 'forbidden-npm.cjs');
      await writeFile(config.npmCli, 'throw Error("Bundled installation must not run npm");');
      return { directory, manifestSha256: createHash('sha256').update(manifest).digest('hex') };
    };
    await run({ config, catalog, fetch, calls, publish, bundle });
  } finally { await rm(root, { recursive: true, force: true }); }
}

test('native Windows starts background setup and restores an empty scheduler slot', {
  skip: process.env.LUCIDITY_WINDOWS_START_FIXTURE !== '1',
  timeout: 180_000,
}, () => fixture(async ({ config, catalog, fetch, bundle }) => {
  assert(process.platform === 'win32' && process.env.RUNNER_ENVIRONMENT === 'github-hosted');
  const fixtureHome = join(config.directory, '..', 'fixture home');
  const managed = join(fixtureHome, '.lucidity', 'managed');
  const retainedStore = join(fixtureHome, '.lucidity', 'desktop-bootstrap');
  const packaged = await bundle();
  await mkdir(managed, { recursive: true });
  await mkdir(retainedStore);
  // Desktop resolves the retained store through the native filesystem before preparing the seed.
  const retained = join(await realpath(retainedStore), 'fixture');
  await rename(packaged.directory, retained);
  config.bundledRuntime = { ...packaged, directory: await realpath(retained) };
  config.directory = await realpath(managed);
  const home = await realpath(fixtureHome);
  const accepted = await (await fetch(config.feedUrl)).text();
  catalog.sequence++;
  catalog.distributionPaused = true;
  const rejected = await (await fetch(config.feedUrl)).text();
  catalog.sequence++;
  catalog.distributionPaused = false;
  const restored = await (await fetch(config.feedUrl)).text();
  const input = join(home, 'fixture.json');
  await writeFile(input, JSON.stringify({ home, config, accepted, rejected, restored }));

  const script = fileURLToPath(new URL('../../scripts/windows-background-setup-fixture.mjs', import.meta.url));
  const keys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
    'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
  const inherited = Object.fromEntries(keys.filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
  const cleanControl = process.env.LUCIDITY_WINDOWS_CLEAN_CONTROL === '1';
  const result = spawnSync(process.execPath, [script, input], {
    env: { ...(cleanControl ? inherited : { ...process.env, HOME: home }), USERPROFILE: home,
      RUNNER_ENVIRONMENT: 'github-hosted', LUCIDITY_WINDOWS_START_FIXTURE: '1' },
    encoding: 'utf8', timeout: 160_000, windowsHide: true,
  });
  const milestones = ['fixture-home-verified', 'fixture-identity-read', 'prepare', 'bootstrap-prepared', 'setup-listening', 'catalog-rejected', 'retry',
    'supervisor-started', 'scheduler-restored'];
  const failureCodes = ['scheduler-register-failed', 'scheduler-start-failed', 'scheduler-definition-mismatch',
    'catalog-rejected-on-retry', 'start-background-rejected', 'start-background-transport-failed',
    'setup-session-rejected', 'setup-host-rejected', 'setup-config-missing', 'unexpected-start',
    'fixture-eacces', 'fixture-eperm', 'fixture-enoent', 'fixture-einval', 'fixture-err_sqlite_error',
    'fixture-bundle-path', 'fixture-installation-path', 'fixture-inspection-timeout', 'fixture-inspection-failed'];
  const allowed = new Set([...milestones, ...failureCodes]);
  const output = (result.stdout ?? '').split(/\r?\n/).filter(line => allowed.has(line));
  assert.equal(result.status, 0, `Windows fixture stopped after: ${output.join(', ')}`);
  assert.deepEqual(output, milestones);
  console.log(`Windows setup fixture: ${output.join(', ')}`);
}, `import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
writeFileSync(join(dirname(process.argv[2]), 'fixture-started'), 'fixture only');`));

test('bootstrap prepares a real locked package, persists policy, and safely resumes without executing it', () => fixture(async ({ config, fetch, calls }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  assert.deepEqual(JSON.parse(await readFile(result.configPath, 'utf8')), config);
  await access(result.supervisorEntry);
  assert.deepEqual(calls, [config.feedUrl, config.release.runtimeArchives![platform]!.archiveUrl, config.feedUrl]);
  assert.deepEqual(await prepareUpdateBootstrap(config, { fetch }), result);
  assert.equal(calls.length, 4);
  await assert.rejects(prepareUpdateBootstrap({ ...config, feedUrl: 'https://other.example.com/feed' }, { fetch }), /cannot be overwritten/);
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try {
    assert.equal(journal.read().checkpoint?.sequence, 1);
    await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /already running/);
  } finally { journal.close(); }
}));

test('bundled bootstrap copies the verified runtime without npm or an archive download and resumes without the bundle', () => fixture(async ({ config, fetch, calls, bundle }) => {
  config.bundledRuntime = await bundle();
  await writeFile(join(config.bundledRuntime.directory, 'lucidity/unlisted.js'), 'must not install');
  const result = await prepareUpdateBootstrap(config, { fetch });
  assert.deepEqual(calls, [config.feedUrl, config.feedUrl]);
  assert.equal(await readFile(join(result.runtime.cwd, 'node_modules/fixture/index.js'), 'utf8'), 'export default 42;');
  await assert.rejects(access(join(result.runtime.cwd, 'unlisted.js')));
  if (process.platform !== 'win32') assert.ok((await stat(join(result.runtime.cwd, 'bin/lucidity.js'))).mode & 0o100);
  await rm(config.bundledRuntime.directory, { recursive: true });
  assert.deepEqual(await prepareUpdateBootstrap(config, { fetch }), result);
  assert.deepEqual(calls, [config.feedUrl, config.feedUrl, config.feedUrl]);
}));

test('an installer whose hosted agent archive was deleted still sets up from its bundled copy', () => fixture(async ({ config, catalog, fetch, calls, bundle, publish }) => {
  config.bundledRuntime = await bundle();
  await publish('0.11.0');
  catalog.clients.push({ id: 'macos-0.5.0', generation: 1, platform: 'macos', appVersion: '0.5.0', protocols: [1],
    minimumDaemon: '0.10.0', recommendedDaemon: '0.10.0', supported: false });
  const deleted = config.release.runtimeArchives![platform]!.archiveUrl;
  const afterCleanup = (async (input: any, init?: any) => {
    if (String(input) !== deleted) return fetch(input, init);
    calls.push(deleted);
    return new Response('not found', { status: 404 });
  }) as typeof globalThis.fetch;
  await prepareUpdateBootstrap(config, { fetch: afterCleanup });
  assert.equal(calls.includes(deleted), false);
  // Without the bundled copy the same setup needs the hosted file, and fails.
  const { bundledRuntime: _, ...download } = config;
  await assert.rejects(prepareUpdateBootstrap({ ...download, directory: `${config.directory}-download` }, { fetch: afterCleanup }),
    /did not return the expected archive/);
  assert.equal(calls.includes(deleted), true);
}));

test('corrupt bundled bytes fail without falling back to npm and a repaired bundle can retry', () => fixture(async ({ config, fetch, calls, bundle }) => {
  config.bundledRuntime = await bundle();
  const file = join(config.bundledRuntime.directory, 'lucidity/dist/index.js'), original = await readFile(file);
  await writeFile(file, 'corrupt');
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /failed verification/);
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
  await assert.rejects(access(join(config.directory, 'runtimes', config.release.version)));
  assert.equal((await readdir(join(config.directory, 'runtimes'))).some(name => name.startsWith('.prepare-')), false);
  await writeFile(file, original);
  await prepareUpdateBootstrap(config, { fetch });
  assert.ok(calls.every(url => url === config.feedUrl));
}));

test('bundled bootstrap rejects changed inventory, escaping links and mismatched provenance', () => fixture(async ({ config, fetch, bundle }) => {
  config.bundledRuntime = await bundle();
  const root = config.bundledRuntime.directory, inventory = join(root, 'manifest.json');
  const raw = await readFile(inventory, 'utf8'), manifest = JSON.parse(raw);
  await writeFile(inventory, `${raw} `);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /inventory differs/);
  await writeFile(inventory, raw);
  const entry = join(root, 'lucidity/dist/index.js');
  await rename(entry, join(root, 'outside.js'));
  await symlink(join(root, 'outside.js'), entry);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /ownership or path/);
  await rm(entry); await rename(join(root, 'outside.js'), entry);
  const change = async (value: unknown) => {
    const content = JSON.stringify(value); await writeFile(inventory, content);
    config.bundledRuntime!.manifestSha256 = createHash('sha256').update(content).digest('hex');
  };
  await change({ ...manifest, platform: 'unsupported' });
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /platform/);
  await change({ ...manifest, bootstrap: { release: { ...config.release, stateEpoch: 2 } } });
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /release/);
  await change({ ...manifest, files: { ...manifest.files, 'lucidity/../escape': 'a'.repeat(64) } });
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }));
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
}));

test('bundled bootstrap still requires approval before copying and rechecks withdrawal before activation', () => fixture(async ({ config, catalog, fetch, calls, bundle }) => {
  config.bundledRuntime = await bundle();
  catalog.distributionPaused = true;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  await assert.rejects(access(join(config.directory, 'runtimes', config.release.version)));
  catalog.distributionPaused = false; catalog.sequence++;
  let requests = 0;
  const withdrawingFetch: typeof fetch = async (...args) => {
    if (++requests === 2) { catalog.sequence++; catalog.withdrawnVersions.push(config.release.version); }
    return fetch(...args);
  };
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: withdrawingFetch }), /not approved/);
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
  assert.ok(calls.every(url => url === config.feedUrl));
}));

test('bundled runtime publication rejects invalid receipts, missing entries, collisions and cancellation', async t => {
  for (const problem of ['receipt', 'missing entry', 'collision', 'cancelled']) {
    await t.test(problem, () => fixture(async ({ config, fetch, bundle }) => {
      config.bundledRuntime = await bundle();
      const root = config.bundledRuntime.directory, inventory = join(root, 'manifest.json');
      const manifest = JSON.parse(await readFile(inventory, 'utf8'));
      if (problem === 'receipt') {
        const relative = 'lucidity/.lucidity-release.json', content = JSON.stringify({ ...config.release, stateEpoch: 2 });
        await writeFile(join(root, relative), content);
        manifest.files[relative] = createHash('sha256').update(content).digest('hex');
      } else if (problem === 'missing entry') delete manifest.files['lucidity/dist/updateService.js'];
      else if (problem === 'collision') manifest.files['LUCIDITY/package.json'] = manifest.files['lucidity/package.json'];
      const raw = JSON.stringify(manifest); await writeFile(inventory, raw);
      config.bundledRuntime.manifestSha256 = createHash('sha256').update(raw).digest('hex');
      const signal = problem === 'cancelled' ? AbortSignal.abort(Error('cancelled')) : undefined;
      await assert.rejects(prepareUpdateBootstrap(config, { fetch, signal }),
        problem === 'receipt' ? /receipt differs/ : problem === 'missing entry' ? /incomplete/ : problem === 'collision' ? /colliding/ : /cancelled/);
      await assert.rejects(access(join(config.directory, 'bootstrap.json')));
      await assert.rejects(access(join(config.directory, 'runtimes', config.release.version)));
    }));
  }
});

test('a later daemon version installs complete dependencies without npm after bundled first setup', () => fixture(async ({ config, fetch, calls, bundle, publish }) => {
  config.bundledRuntime = await bundle();
  await prepareUpdateBootstrap(config, { fetch });
  const next = await publish('0.11.0');
  const runtime = await prepareDaemonRuntime(next, join(config.directory, 'runtimes'), { npmCli: config.npmCli, fetch });
  assert.equal(JSON.parse(await readFile(join(runtime.cwd, 'package.json'), 'utf8')).version, next.version);
  assert.equal(calls.includes(config.release.runtimeArchives![platform]!.archiveUrl), false);
  assert.equal(calls.filter(url => url === next.runtimeArchives![platform]!.archiveUrl).length, 1);
}));

test('retrying prepared setup revalidates withdrawal and preserves the existing runtime and configuration', () => fixture(async ({ config, catalog, fetch, calls }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  const original = await readFile(result.configPath, 'utf8');
  catalog.sequence++;
  catalog.withdrawnVersions.push(config.release.version);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  assert.equal(await readFile(result.configPath, 'utf8'), original);
  await access(result.supervisorEntry);
  assert.equal(calls.filter(url => url === config.release.runtimeArchives![platform]!.archiveUrl).length, 1);
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try { assert.equal(journal.read().checkpoint?.sequence, 2); assert.equal(journal.allowNewWork(), false); }
  finally { journal.close(); }
}));

test('prepared setup cannot bypass offline, expired, paused or forged catalog checks', () => fixture(async ({ config, catalog, fetch }) => {
  const result = await prepareUpdateBootstrap(config, { fetch });
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: async () => { throw Error('offline'); } }), /offline/);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: async () => new Response('{}') }));
  await assert.rejects(prepareUpdateBootstrap(config, { fetch, now: () => Date.now() + 7200_000 }), /expired/);
  catalog.sequence++;
  catalog.distributionPaused = true;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  await access(result.supervisorEntry);
}));

test('withdrawal during preparation preserves the restriction and never writes an activation configuration', () => fixture(async ({ config, catalog, fetch }) => {
  const changingFetch = (async (...args: Parameters<typeof fetch>) => {
    const response = await fetch(...args);
    if (String(args[0]) === config.release.runtimeArchives![platform]!.archiveUrl) { catalog.sequence++; catalog.withdrawnVersions.push(config.release.version); }
    return response;
  }) as typeof fetch;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: changingFetch }), /not approved/);
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
  const journal = new UpdateJournal(join(config.directory, 'journal'), { version: config.release.version, stateEpoch: 1, channel: 'stable' });
  try { assert.equal(journal.read().checkpoint?.sequence, 2); assert.equal(journal.allowNewWork(), false); }
  finally { journal.close(); }
}));

test('unsupported runtime and paused, forged or undeclared releases cannot bootstrap', () => fixture(async ({ config, catalog, fetch, calls }) => {
  assert.throws(() => assertBootstrapRuntime(config, 'unsupported'), /does not support/);
  assert.throws(() => assertBootstrapRuntime(config, undefined, '20.0.0'), /does not support/);
  await assert.rejects(prepareUpdateBootstrap({ ...config, release: { ...config.release, updateProtocol: 2 } }, { fetch }), /does not support/);
  catalog.distributionPaused = true;
  await assert.rejects(prepareUpdateBootstrap(config, { fetch }), /not approved/);
  assert.equal(calls.includes(config.release.runtimeArchives![platform]!.archiveUrl), false);
  await assert.rejects(prepareUpdateBootstrap(config, { fetch: (async () => new Response('{}')) as typeof fetch }));
  await assert.rejects(access(join(config.directory, 'bootstrap.json')));
}));

async function migrationFixture(run: (f: {
  request: { schema: 1; currentConfig: string; previousNode: string; candidate: ReturnType<typeof UpdateBootstrapSchema.parse> };
  options: Parameters<typeof upgradeBootstrap>[1]; original: string; catalog: ReleaseCatalog;
  journal(): UpdateJournal;
}) => Promise<void>, platform: 'darwin' | 'linux' = 'darwin') {
  return fixture(async ({ config, catalog, fetch, publish }) => {
    // Model the private, operator-provisioned tools required by migration. Hosted
    // CI Node/npm may belong to root or be group-writable; never chmod that install.
    const originalNode = process.execPath;
    const tools = join(config.directory, 'test-tools');
    await mkdir(tools, { recursive: true, mode: 0o700 });
    const node = join(tools, process.platform === 'win32' ? 'node.exe' : 'node');
    await copyFile(originalNode, node, constants.COPYFILE_FICLONE);
    await chmod(node, 0o700);
    config.npmCli = join(tools, 'npm.mjs');
    await writeFile(config.npmCli, `await import(${JSON.stringify(pathToFileURL(npmCli!).href)});`, { mode: 0o600 });
    // Tests in this file are serial. The replacement has the running executable's
    // exact bytes, and real version probes still execute it through the guard.
    process.execPath = node;
    try {
      const prepared = await prepareUpdateBootstrap(config, { fetch });
      const servicePath = join(config.directory, platform === 'linux' ? 'linux-updater.service' : 'test-updater.plist');
      const definition = (node: string, supervisorEntry: string, configPath: string) => updateServicePlan({
        platform, home: config.directory, node, supervisorEntry, configPath, logs: join(config.directory, 'logs'), uid: 501,
      }).contents;
      const original = definition(process.execPath, prepared.supervisorEntry, prepared.configPath);
      await writeFile(servicePath, original, { mode: 0o600 });
      const next = await publish('0.11.0');
      const request = { schema: 1 as const, currentConfig: prepared.configPath, previousNode: process.execPath, candidate: { ...config, release: next } };
      await run({ request, original, catalog,
        options: { daemonDirectory: join(config.directory, 'test-daemon'), servicePath, definition, assertUnloaded: async () => {},
          ...(platform === 'linux' ? linuxBootstrapService({ home: config.directory, directory: config.directory,
            logs: join(config.directory, 'logs'), daemonDirectory: join(config.directory, 'test-daemon') },
            async (_command, args) => ({ stdout: `Id=${args[2]}\nLoadState=not-found\nActiveState=inactive\nSubState=dead\n` })) : {}), fetch },
        journal: () => new UpdateJournal(join(config.directory, 'journal'), { ...config.release, channel: config.channel }),
      });
    } finally { process.execPath = originalNode; }
  });
}

test('bootstrap upgrade switches supervisor and configuration with complete archives, retries and rolls back without rewinding journal', () => migrationFixture(async f => {
  const before = f.journal(); const state = before.read(); before.close();
  const result = await upgradeBootstrap(f.request, f.options);
  assert.equal(result.nodeVersion, process.versions.node);
  assert.match(result.npmVersion, /^\d+\.\d+\.\d+$/);
  assert.ok((await readFile(f.options.servicePath, 'utf8')).includes(join('runtimes', '0.11.0', 'runtime/dist/updateService.js')));
  assert.deepEqual(JSON.parse(await readFile(result.configPath, 'utf8')), f.request.candidate);
  assert.equal((await upgradeBootstrap(f.request, f.options)).receiptPath, result.receiptPath);
  const after = f.journal(); const migrated = after.read(); after.close();
  for (const key of ['current', 'previous', 'clients', 'doctor', 'pending', 'failedVersions'] as const)
    assert.deepEqual(migrated[key], state[key]);
  assert.equal(migrated.checkpoint?.sequence, f.catalog.sequence);
  assert.equal(await rollbackBootstrap(result.receiptPath, f.options), f.request.currentConfig);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  assert.equal(await rollbackBootstrap(result.receiptPath, f.options), f.request.currentConfig);
  const restored = f.journal(); assert.deepEqual(restored.read(), migrated); restored.close();
}));

test('loaded service, supervisor lock and daemon lock each prevent bootstrap migration', () => migrationFixture(async f => {
  await assert.rejects(upgradeBootstrap(f.request, { ...f.options, assertUnloaded: async () => { throw Error('loaded service'); } }), /loaded/);
  const supervisor = f.journal();
  try { await assert.rejects(upgradeBootstrap(f.request, f.options), /already running/); } finally { supervisor.close(); }
  const daemon = new DaemonLease(f.options.daemonDirectory);
  try { await assert.rejects(upgradeBootstrap(f.request, f.options), /already running/); } finally { daemon.close(); }
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
}));

test('UTF-16 service migration and rollback preserve BOM, exact bytes and retry safety', () => migrationFixture(async f => {
  const originalDefinition = f.options.definition;
  const original = `\uFEFF${f.original}`;
  f.options.definition = (...args) => `\uFEFF${originalDefinition(...args)}`;
  f.options.serviceEncoding = 'utf16le';
  await writeFile(f.options.servicePath, original, 'utf16le');
  const before = await readFile(f.options.servicePath);
  const result = await upgradeBootstrap(f.request, f.options);
  const after = await readFile(f.options.servicePath);
  assert.deepEqual([...after.subarray(0, 2)], [0xff, 0xfe]);
  assert.notDeepEqual(after, before);
  assert.ok(after.toString('utf16le').includes(result.configPath));
  await upgradeBootstrap(f.request, f.options);
  await assert.rejects(rollbackBootstrap(result.receiptPath, { ...f.options, serviceEncoding: 'utf8' }), /definition changed/);
  assert.deepEqual(await readFile(f.options.servicePath), after);
  await rollbackBootstrap(result.receiptPath, f.options);
  assert.deepEqual(await readFile(f.options.servicePath), before);
}));

test('bootstrap migration rejects trust changes, downgrade and incompatible state before changing service', () => migrationFixture(async f => {
  for (const patch of [{ feedUrl: 'https://other.example.com/feed' }, { directory: join(f.request.candidate.directory, 'other') },
    { release: { ...f.request.candidate.release, version: '0.1.0', archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.1.0.tgz' } },
    { release: { ...f.request.candidate.release, stateEpoch: 2 } }]) {
    await assert.rejects(upgradeBootstrap({ ...f.request, candidate: { ...f.request.candidate, ...patch } }, f.options), /cannot change|requires a separate/);
  }
  const npm = join(f.request.candidate.directory, 'old-npm.js');
  await writeFile(npm, 'console.log("1.0.0")', { mode: 0o600 });
  await assert.rejects(upgradeBootstrap({ ...f.request, candidate: { ...f.request.candidate, npmCli: npm } }, f.options), /downgrade Node or npm/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
}));

test('withdrawal or offline feed leaves original bootstrap intact and preserves newly learned policy', () => migrationFixture(async f => {
  await assert.rejects(upgradeBootstrap(f.request, { ...f.options, fetch: async () => { throw Error('offline'); } }), /offline/);
  f.catalog.withdrawnVersions.push(f.request.candidate.release.version); f.catalog.sequence++;
  await assert.rejects(upgradeBootstrap(f.request, f.options), /not approved/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  const journal = f.journal(); assert.equal(journal.read().checkpoint?.sequence, f.catalog.sequence); journal.close();
}));

test('interrupted bootstrap switch resumes from durable preparation and preserves concurrent edits', () => migrationFixture(async f => {
  let boundaries = 0;
  await assert.rejects(upgradeBootstrap(f.request, { ...f.options, assertUnloaded: async () => {
    if (++boundaries === 2) throw Error('interrupted before switch');
  } }), /interrupted/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  const result = await upgradeBootstrap(f.request, f.options);
  await writeFile(f.options.servicePath, 'another service', { mode: 0o600 });
  await assert.rejects(rollbackBootstrap(result.receiptPath, f.options), /definition changed/);
  await assert.rejects(upgradeBootstrap(f.request, f.options), /definition differs/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), 'another service');
}));

test('rollback refuses changed bootstrap or receipt and a still-running replacement', () => migrationFixture(async f => {
  const result = await upgradeBootstrap(f.request, f.options);
  const installed = await readFile(f.options.servicePath, 'utf8');
  await assert.rejects(rollbackBootstrap(result.receiptPath, { ...f.options, assertUnloaded: async () => { throw Error('loaded'); } }), /loaded/);
  const original = await readFile(f.request.currentConfig, 'utf8');
  await writeFile(f.request.currentConfig, JSON.stringify({ ...JSON.parse(original), pollSeconds: 600 }));
  await assert.rejects(rollbackBootstrap(result.receiptPath, f.options), /configuration has changed/);
  await writeFile(f.request.currentConfig, original);
  const receipt = JSON.parse(await readFile(result.receiptPath, 'utf8'));
  await writeFile(result.receiptPath, JSON.stringify({ ...receipt, oldService: 'changed' }));
  await assert.rejects(rollbackBootstrap(result.receiptPath, f.options), /another installation/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), installed);
}));

test('a pending daemon transaction blocks bootstrap upgrade and rollback until explicit recovery', () => migrationFixture(async f => {
  f.catalog.minimumVersion = f.request.candidate.release.version;
  const result = await upgradeBootstrap(f.request, f.options);
  const journal = f.journal();
  journal.recordStaged(f.request.candidate.release, { managed: true, platform: `${process.platform}-${process.arch}`,
    nodeVersion: process.versions.node, updateProtocol: 1, rolloutBucket: 0 });
  journal.close();
  await assert.rejects(upgradeBootstrap(f.request, f.options), /pending daemon update/);
  await assert.rejects(rollbackBootstrap(result.receiptPath, f.options), /pending daemon update/);
  const recovery = f.journal(); assert.equal(recovery.read().pending?.phase, 'staged'); recovery.discardStaged(); recovery.close();
  assert.equal(await rollbackBootstrap(result.receiptPath, f.options), f.request.currentConfig);
}));

test('withdrawal while staging a new supervisor prevents the service switch', () => migrationFixture(async f => {
  const fetch = f.options.fetch!;
  await assert.rejects(upgradeBootstrap(f.request, { ...f.options, fetch: async (...args) => {
    const response = await fetch(...args);
    if (String(args[0]) === f.request.candidate.release.runtimeArchives![platform]!.archiveUrl) {
      f.catalog.withdrawnVersions.push(f.request.candidate.release.version); f.catalog.sequence++;
    }
    return response;
  } }), /not approved/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  const journal = f.journal(); assert.equal(journal.read().checkpoint?.sequence, f.catalog.sequence); journal.close();
}));

test('Node executable and npm CLI paths move together and explicit rollback restores their old configuration', () => migrationFixture(async f => {
  const previousNode = join(f.request.candidate.directory, process.platform === 'win32' ? 'previous-node.exe' : 'previous-node');
  await copyFile(process.execPath, previousNode, constants.COPYFILE_FICLONE);
  f.request.previousNode = previousNode;
  const oldConfig = JSON.parse(await readFile(f.request.currentConfig, 'utf8'));
  const original = f.options.definition(previousNode,
    join(oldConfig.directory, 'runtimes', oldConfig.release.version, 'runtime/dist/updateService.js'), f.request.currentConfig);
  await writeFile(f.options.servicePath, original);
  const replacementNpm = join(f.request.candidate.directory, 'replacement-npm.mjs');
  await writeFile(replacementNpm, `await import(${JSON.stringify(pathToFileURL(npmCli!).href)});`, { mode: 0o600 });
  f.request.candidate.npmCli = replacementNpm;
  const result = await upgradeBootstrap(f.request, f.options);
  assert.equal(JSON.parse(await readFile(result.configPath, 'utf8')).npmCli, replacementNpm);
  assert.equal((await readFile(f.options.servicePath, 'utf8')).includes(previousNode), false);
  await rollbackBootstrap(result.receiptPath, f.options);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), original);
  assert.equal(JSON.parse(await readFile(f.request.currentConfig, 'utf8')).npmCli, oldConfig.npmCli);
}));

test('bootstrap upgrade refuses a redirected receipt directory without writing outside its installation', () => migrationFixture(async f => {
  const outside = join(f.request.candidate.directory, 'outside');
  await mkdir(outside, { mode: 0o700 });
  await symlink(outside, join(f.request.candidate.directory, 'bootstrap-upgrades'), process.platform === 'win32' ? 'junction' : 'dir');
  await assert.rejects(upgradeBootstrap(f.request, f.options), /Unsafe installation|canonical/);
  assert.deepEqual(await readdir(outside), []);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
}));

test('Linux detached unit migration and rollback preserve daemon state with fixture systemd responses', () => migrationFixture(async f => {
  const before = f.journal(), state = before.read(); before.close();
  const result = await upgradeBootstrap(f.request, f.options);
  const contents = await readFile(f.options.servicePath, 'utf8');
  assert.match(contents, /Description=Lucidity computer updater/);
  assert.ok(contents.includes(result.configPath.replaceAll('\\', '\\\\'))); // systemd escapes Windows fixture paths.
  assert.equal(await rollbackBootstrap(result.receiptPath, f.options), f.request.currentConfig);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  const after = f.journal();
  try { for (const field of ['current', 'previous', 'clients', 'doctor', 'pending'] as const) assert.deepEqual(after.read()[field], state[field]); }
  finally { after.close(); }
}, 'linux'));

test('prepared bootstrap validation works under stopped ownership and follows forward/rollback definitions', () => migrationFixture(async f => {
  const result = await upgradeBootstrap(f.request, f.options);
  const journal = f.journal(), before = journal.read();
  const daemon = new DaemonLease(f.options.daemonDirectory);
  try {
    await assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', f.options);
    await assert.rejects(assertPreparedBootstrap(f.request, result.receiptPath, 'previous', f.options), /definition has changed/);
    assert.deepEqual(journal.read(), before);
  } finally { daemon.close(); journal.close(); }
  await rollbackBootstrap(result.receiptPath, f.options);
  await assertPreparedBootstrap(f.request, result.receiptPath, 'previous', f.options);
  await assert.rejects(assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', f.options), /definition has changed/);
  // Recovery of the previous version must not depend on a healthy candidate.
  await writeFile(result.configPath, 'corrupt candidate');
  await assertPreparedBootstrap(f.request, result.receiptPath, 'previous', f.options);
}));

test('prepared bootstrap validation rejects changed configs, definitions and missing runtime without repairing them', () => migrationFixture(async f => {
  const result = await upgradeBootstrap(f.request, f.options);
  const check = () => assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', f.options);
  for (const path of [f.request.currentConfig, result.configPath]) {
    const original = await readFile(path, 'utf8');
    await writeFile(path, JSON.stringify({ ...JSON.parse(original), pollSeconds: 600 }));
    await assert.rejects(check(), /configuration has changed/);
    await writeFile(path, original);
  }
  const service = await readFile(f.options.servicePath, 'utf8');
  await writeFile(f.options.servicePath, 'foreign service');
  await assert.rejects(check(), /definition has changed/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), 'foreign service');
  await writeFile(f.options.servicePath, service);
  const entry = join(f.request.candidate.directory, 'runtimes', f.request.candidate.release.version, 'runtime/dist/updateService.js');
  await rename(entry, entry + '.saved');
  try {
    await assert.rejects(check(), /ENOENT/);
    await assert.rejects(access(entry), /ENOENT/);
  } finally { await rename(entry + '.saved', entry); }
  const provenancePath = join(f.request.candidate.directory, 'runtimes', f.request.candidate.release.version, '.lucidity-installation.json');
  const provenance = await readFile(provenancePath, 'utf8');
  await writeFile(provenancePath, JSON.stringify({ ...JSON.parse(provenance), artifact: `sha512-${Buffer.alloc(64).toString('base64')}` }));
  await assert.rejects(check(), /runtime provenance/);
  await writeFile(provenancePath, provenance);
  const store = join(f.request.candidate.directory, 'runtimes');
  await rename(store, store + '.saved');
  try {
    await assert.rejects(check(), /ENOENT/);
    await assert.rejects(access(store), /ENOENT/);
  } finally { await rename(store + '.saved', store); }
  await check();
}));

test('prepared bootstrap validation binds the receipt to the trusted request, location and service encoding', () => migrationFixture(async f => {
  f.options.serviceEncoding = 'utf16le';
  const definition = f.options.definition;
  f.options.definition = (...args) => '\uFEFF' + definition(...args);
  await writeFile(f.options.servicePath, '\uFEFF' + f.original, 'utf16le');
  const result = await upgradeBootstrap(f.request, f.options);
  await assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', f.options);
  await assert.rejects(assertPreparedBootstrap({ ...f.request, candidate: { ...f.request.candidate, pollSeconds: 600 } },
    result.receiptPath, 'candidate', f.options), /provisioned replacement request/);
  const copy = join(f.request.candidate.directory, 'copied-receipt.json');
  await copyFile(result.receiptPath, copy);
  await assert.rejects(assertPreparedBootstrap(f.request, copy, 'candidate', f.options), /another installation/);
  await assert.rejects(assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', { ...f.options, serviceEncoding: 'utf8' }), /definition has changed/);
  await assert.rejects(assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', {
    ...f.options, definition: () => 'unexpected definition',
  }), /definition has changed/);
  await assertPreparedBootstrap(f.request, result.receiptPath, 'candidate', f.options);
}));

test('receipt-backed Windows adapter validates before registration and on already-running launch retries', () => migrationFixture(async f => {
  const result = await upgradeBootstrap(f.request, f.options);
  const receipt = JSON.parse(await readFile(result.receiptPath, 'utf8'));
  let state: WindowsTaskState = { version: 'absent', running: false }, launches = 0, registrations = 0;
  // Native Task Scheduler behavior has separate acceptance coverage. Here actual
  // migration receipts/configs/runtimes are checked across the helper boundary.
  const createTask: typeof windowsTaskRegistration = options => ({
    inspect: async () => ({ ...state }),
    register: version => options.withStoppedOwnership(async () => {
      registrations++; state = { version, running: false }; return { ...state };
    }),
    start: async version => { launches++; state = { version, running: true }; return { ...state }; },
    detach: async () => { state = { version: 'absent', running: false }; return { ...state }; },
  });
  const options = { sid: 'S-1-5-21-1-2-3-1001', name: 'Lucidity-Updater-S-1-5-21-1-2-3-1001', systemRoot: 'C:\\Windows',
    previous: receipt.oldService as string, candidate: receipt.nextService as string,
    migration: { request: f.request, receiptPath: result.receiptPath, service: f.options },
    async withStoppedOwnership<T>(operation: () => Promise<T>) {
      const journal = f.journal(), daemon = new DaemonLease(f.options.daemonDirectory);
      try { return await operation(); } finally { daemon.close(); journal.close(); }
    },
    async replace() { assert.fail('launch validation must not migrate'); },
    async restore() { assert.fail('launch validation must not roll back'); },
  };
  const mismatch = windowsBootstrapReplacement({ ...options, candidate: 'foreign XML' }, createTask);
  await assert.rejects(mismatch.start('candidate'), /registration differs/);
  assert.equal(registrations, 0); assert.equal(launches, 0);
  const adapter = windowsBootstrapReplacement(options, createTask);
  await adapter.start('candidate');
  assert.equal(registrations, 1); assert.equal(launches, 1);
  await writeFile(result.configPath, JSON.stringify({ ...f.request.candidate, pollSeconds: 600 }));
  await assert.rejects(adapter.start('candidate'), /configuration has changed/);
  assert.equal(registrations, 1); assert.equal(launches, 1);
}));

test('migration recovery data is durable before drain and supports abort before any candidate preparation', () => migrationFixture(async f => {
  const journal = f.journal(), daemon = new DaemonLease(f.options.daemonDirectory);
  const before = journal.read();
  const options = { ...f.options, assertUnloaded: async () => { throw Error('still loaded'); },
    fetch: async () => { throw Error('must not fetch during preparation'); } };
  let plan: Awaited<ReturnType<typeof prepareBootstrapUpgrade>>;
  try {
    plan = await prepareBootstrapUpgrade(f.request, options);
    assert.deepEqual(await prepareBootstrapUpgrade(f.request, options), plan);
    assert.deepEqual(journal.read(), before);
    assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
    await assert.rejects(access(join(f.request.candidate.directory, 'runtimes', '0.11.0')), /ENOENT/);
  } finally { daemon.close(); journal.close(); }
  const operations = await bootstrapUpgradeOperations(f.request, plan.receiptPath, f.options, plan.requestHash);
  await operations.restore(); // Receipt is valid even though migration never began.
  await operations.assertPrepared('previous');
  await assert.rejects(operations.assertPrepared('candidate'), /ENOENT/);
  const offline = await bootstrapUpgradeOperations(f.request, plan.receiptPath, {
    ...f.options, fetch: async () => { throw Error('offline'); },
  }, plan.requestHash);
  await assert.rejects(offline.replace(), /offline/);
  await offline.restore();
  await offline.assertPrepared('previous');
  const after = f.journal();
  try { assert.deepEqual(after.read(), before); } finally { after.close(); }
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
}));

test('migration effects bind saved intent, ownership destination and immutable receipt without repairing missing data', () => migrationFixture(async f => {
  const plan = await prepareBootstrapUpgrade(f.request, f.options);
  for (const options of [ { ...f.options, daemonDirectory: join(f.options.daemonDirectory, 'other') },
    { ...f.options, serviceEncoding: 'utf16le' as const }, { ...f.options, definition: () => 'different definition' } ]) {
    await assert.rejects(bootstrapUpgradeOperations(f.request, plan.receiptPath, options, plan.requestHash), /immutable replacement intent/);
  }
  await assert.rejects(bootstrapUpgradeOperations(f.request, plan.receiptPath, f.options, '0'.repeat(64)), /immutable replacement intent/);
  await assert.rejects(bootstrapUpgradeOperations({ ...f.request, candidate: { ...f.request.candidate, pollSeconds: 600 } },
    plan.receiptPath, f.options, plan.requestHash), /immutable replacement intent/);
  const operations = await bootstrapUpgradeOperations(f.request, plan.receiptPath, f.options, plan.requestHash);
  const saved = await readFile(plan.receiptPath, 'utf8');
  const changed = JSON.parse(saved); changed.oldConfig.pollSeconds = 600;
  await writeFile(plan.receiptPath, JSON.stringify(changed));
  for (const effect of [operations.replace, operations.restore, () => operations.assertPrepared('previous')])
    await assert.rejects(effect(), /receipt changed/);
  await rm(plan.receiptPath);
  await assert.rejects(operations.restore(), /ENOENT/);
  await assert.rejects(operations.replace(), /ENOENT/);
  await assert.rejects(access(plan.receiptPath), /ENOENT/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
  await writeFile(plan.receiptPath, saved, { mode: 0o600 });
  // Rebinding rejects changed recovery input instead of silently adopting it.
  await writeFile(f.request.currentConfig, JSON.stringify(changed.oldConfig));
  await assert.rejects(operations.restore(), /configuration has changed/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
}));

test('Windows migration binding resumes a lost replace reply and rolls back with real durable helper state', {
  skip: process.platform !== 'darwin' && process.platform !== 'win32',
}, async t => {
  const { directory } = await privateControlFixture(t, 'lucidity-migration-helper-');
  await migrationFixture(async f => {
    const plan = await prepareBootstrapUpgrade(f.request, f.options);
    const intent = { id: randomUUID(), installation: f.request.candidate.directory, requestHash: plan.requestHash };
    let state: WindowsTaskState = { version: 'absent', running: false };
    const createTask: typeof windowsTaskRegistration = options => ({
      inspect: async () => ({ ...state }),
      register: version => options.withStoppedOwnership(async () => { state = { version, running: false }; return { ...state }; }),
      start: async version => { state = { version, running: true }; return { ...state }; },
      detach: async () => { state = { version: 'absent', running: false }; return { ...state }; },
    });
    const options = { sid: 'S-1-5-21-1-2-3-1001', name: 'Lucidity-Updater-S-1-5-21-1-2-3-1001', systemRoot: 'C:\\Windows',
      migration: { request: f.request, receiptPath: plan.receiptPath, requestHash: plan.requestHash, service: f.options },
      async withStoppedOwnership<T>(operation: () => Promise<T>) {
        const journal = f.journal(), daemon = new DaemonLease(f.options.daemonDirectory);
        try { return await operation(); } finally { daemon.close(); journal.close(); }
      },
    };
    const native = await windowsBootstrapMigration(options, createTask);
    const helper = await openReplacementHelper(directory, intent);
    try {
      await assert.rejects(helper.run({ drain: async () => {}, detach: async () => {},
        replace: async () => { await native.replace(); throw Error('lost migration reply'); },
        start: async () => { assert.fail('not yet'); }, verify: async () => {}, resume: async () => {},
      }), /lost migration reply/);
      assert.equal(helper.read().phase, 'replacing');
    } finally { await helper.close(); }
    assert.equal(await readFile(f.options.servicePath, 'utf8'), plan.candidate);
    const resumed = await openReplacementHelper(directory, intent);
    const rebound = await windowsBootstrapMigration(options, createTask);
    try {
      await assert.rejects(resumed.run({ drain: async () => { assert.fail('already drained'); },
        detach: async () => { assert.fail('already detached'); }, replace: rebound.replace,
        start: () => rebound.start('candidate'), verify: async () => { throw Error('candidate not ready'); }, resume: async () => {},
      }), /candidate not ready/);
      assert.equal(resumed.read().phase, 'verifying');
      // Only scheduling/readiness are simulated; migrate/restore use real files,
      // signed fixture catalog, npm preparation and both ownership leases.
      state.running = false;
      await resumed.rollback({ detach: () => rebound.detach('candidate'), restore: rebound.restore,
        startPrevious: () => rebound.start('previous'), verifyPrevious: async () => {}, resumePrevious: async () => {},
      });
      assert.equal(resumed.read().phase, 'rolled_back');
      assert.equal(await readFile(f.options.servicePath, 'utf8'), f.original);
      assert.deepEqual(state, { version: 'previous', running: true });
    } finally { await resumed.close(); }
  });
});

test('bound migration refuses an intervening installed configuration before changing its definition', () => migrationFixture(async f => {
  const plan = await prepareBootstrapUpgrade(f.request, f.options);
  const bound = await bootstrapUpgradeOperations(f.request, plan.receiptPath, f.options, plan.requestHash);
  // Model another completed installation change between preparation and drain.
  // Both config and definition agree, so independent migration would accept it.
  await upgradeBootstrap(f.request, f.options);
  await writeFile(f.request.currentConfig, JSON.stringify(f.request.candidate));
  const changedService = f.options.definition(process.execPath,
    join(f.request.candidate.directory, 'runtimes', '0.11.0', 'runtime/dist/updateService.js'), f.request.currentConfig);
  await writeFile(f.options.servicePath, changedService, { mode: 0o600 });
  const upgrades = join(f.request.candidate.directory, 'bootstrap-upgrades');
  const before = await readdir(upgrades);
  await assert.rejects(bound.replace(), /immutable replacement intent/);
  assert.equal(await readFile(f.options.servicePath, 'utf8'), changedService);
  assert.deepEqual(await readdir(upgrades), before, 'No new receipt may be created by the rejected intent');
}));
