import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';

const root = fileURLToPath(new URL('../', import.meta.url));
const npmCli = process.env.TEST_NPM_CLI ?? process.env.npm_execpath;
assert.ok(npmCli?.endsWith('npm-cli.js'), 'Run with npm or set TEST_NPM_CLI');
const sourceManifest = JSON.parse(await readFile(join(root, 'npm/package.json'), 'utf8'));
const archive = resolve(process.argv[2] ?? join(root, `dist/npm-managed/opencorelabs-lucidity-${sourceManifest.version}.tgz`));
const directory = await mkdtemp(join(tmpdir(), 'lucidity-packaged-update-'));
const home = join(directory, 'home'), state = join(home, '.lucidity'), store = join(directory, 'runtimes');
let host, journal, relay;
const server = createServer((_req, res) => { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{}'); });
const listen = (server) => new Promise((done, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', done); });
const close = (server) => new Promise((done) => server.close(done));
try {
  const bootstrap = join(directory, 'tooling');
  const userConfig = join(directory, 'user.npmrc'), globalConfig = join(directory, 'global.npmrc');
  await writeFile(userConfig, ''); await writeFile(globalConfig, '');
  execFileSync(process.execPath, [npmCli, 'install', '--prefix', bootstrap, archive, '--ignore-scripts', '--no-audit', '--no-fund',
    '--registry=https://registry.npmjs.org/', `--cache=${join(directory, 'cache')}`, `--userconfig=${userConfig}`, `--globalconfig=${globalConfig}`],
    { stdio: 'pipe', timeout: 5 * 60_000, maxBuffer: 1024 * 1024 });
  const installed = join(bootstrap, 'node_modules/@opencorelabs/lucidity');
  const require = createRequire(join(installed, 'package.json'));
  const { create, extract } = require('tar');
  const { WebSocketServer } = require('ws');
  const module = (name) => import(pathToFileURL(join(installed, 'dist', name)).href);
  const { prepareDaemonRuntime, preparedDaemonRuntime } = await module('updates/installer.js');
  const { ProcessRuntimeHost } = await module('updates/processHost.js');
  const { UpdateSupervisor } = await module('updates/supervisor.js');
  const { UpdateJournal } = await module('updates/journal.js');
  const { DaemonLease } = await module('daemonLease.js');
  await mkdir(state, { recursive: true });
  await listen(server);
  const port = server.address().port;
  const chat = createServer(); await listen(chat); const chatPort = chat.address().port; await close(chat);
  const key = 'luc_packaged_acceptance_not_a_real_credential';
  await writeFile(join(state, 'config.json'), JSON.stringify({ apiUrl: `http://127.0.0.1:${port}`, apiKey: key,
    machineName: 'Packaged update acceptance', delivery: 'stdout', scheduledWork: false, weeklyReview: false,
    repos: [], repoRoots: [], capabilities: { tasks: false, memory: false, connected: false }, chatPort }), { mode: 0o600 });
  const marker = join(state, 'acceptance-preserve.txt'); await writeFile(marker, 'preserve local state');
  // Scope the JS home lookup to this child only, without changing HOME or the live daemon.
  // No providers receive requests: every managed child stays paused during this check.
  const preload = join(directory, 'isolated-home.mjs');
  await writeFile(preload, `import os from 'node:os';\nimport { syncBuiltinESMExports } from 'node:module';\nos.homedir = () => ${JSON.stringify(home)};\nsyncBuiltinESMExports();\n`);
  const acknowledgements = [];
  relay = new WebSocketServer({ server });
  relay.on('connection', (socket, request) => {
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    socket.on('message', (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.type === 'daemon_update_probe') {
        acknowledgements.push(frame.version);
        socket.send(JSON.stringify({ ...frame, type: 'daemon_update_ready' }));
      } else if (frame.t === 'ka') socket.send('{"t":"kb"}');
    });
  });
  const packageDir = join(directory, 'source'); await mkdir(packageDir);
  await extract({ file: archive, cwd: packageDir, strict: true });
  const pkg = join(packageDir, 'package');
  const original = JSON.parse(await readFile(join(pkg, 'package.json'), 'utf8'));
  assert.equal(original.lucidityUpdate?.protocol, 1, 'Use a --managed candidate');
  const parts = original.version.split('.').map(Number);
  const versions = [0, 1, 2].map((increment) => `${parts[0]}.${parts[1]}.${parts[2] + increment}`);
  const releases = [];
  for (const [index, version] of versions.entries()) {
    const manifest = { ...original, version };
    const lock = JSON.parse(await readFile(join(pkg, 'npm-shrinkwrap.json'), 'utf8'));
    lock.version = version; lock.packages[''].version = version;
    await writeFile(join(pkg, 'package.json'), JSON.stringify(manifest));
    await writeFile(join(pkg, 'npm-shrinkwrap.json'), JSON.stringify(lock));
    if (index === 2) await writeFile(join(pkg, 'dist/index.js'), 'throw new Error("intentional acceptance startup failure");');
    const path = join(directory, `${version}.tgz`);
    await create({ cwd: packageDir, file: path, gzip: true, portable: true }, ['package']);
    const bytes = await readFile(path);
    const release = { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
      integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, bytes: bytes.length,
      platforms: [`${process.platform}-${process.arch}`], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: original.lucidityUpdate.stateEpoch };
    await prepareDaemonRuntime(release, store, { npmCli, fetch: async () => new Response(bytes) });
    releases.push(release);
    console.log(`Prepared isolated fixture ${version} from the managed candidate`);
  }
  const environment = { managed: true, platform: `${process.platform}-${process.arch}`, nodeVersion: process.versions.node, updateProtocol: 1, rolloutBucket: 0 };
  const pair = generateKeyPairSync('ed25519');
  const keys = { test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() };
  journal = new UpdateJournal(join(directory, 'journal'), { version: versions[0], stateEpoch: original.lucidityUpdate.stateEpoch, channel: 'internal' });
  const catalog = { schema: 2, channel: 'internal', sequence: 1, issuedAt: new Date(Date.now() - 1000).toISOString(),
    expiresAt: new Date(Date.now() + 3600_000).toISOString(), minimumVersion: versions[0], withdrawnVersions: [], distributionPaused: false,
    serverProtocols: [1], rollout: { percent: 100, salt: 'acceptance' },
    daemons: releases.map((artifact) => ({ artifact, clientProtocols: [1], serverProtocols: [1], features: [] })),
    clients: releases.map((artifact, index) => ({ id: `fixture-${index}`, generation: index + 1, platform: 'ios', appVersion: '1.0.0',
      minimumDaemon: versions[0], recommendedDaemon: artifact.version, supported: true, protocols: [1] })) };
  const payload = Buffer.from(JSON.stringify(catalog));
  journal.acceptManifest(JSON.stringify({ keyId: 'test', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') }), keys);
  host = new ProcessRuntimeHost({
    assertStopped: () => { const lease = new DaemonLease(state); lease.close(); },
    resolveRuntime: (version) => preparedDaemonRuntime(store, releases.find((release) => release.version === version)),
    execArgv: ['--import', pathToFileURL(preload).href], startupTimeoutMs: 30_000,
  });
  // Exercise real packaged startup, relay readiness, shutdown and persisted state.
  // Admission/draining with active provider work is covered separately by process fixtures.
  const pausedHost = { start: (version) => host.start(version), stop: () => host.stop(), quiesce: () => host.quiesce(), resume: async () => {} };
  const supervisor = new UpdateSupervisor(journal, pausedHost, { environment });
  await supervisor.boot(); assert.equal(host.ready, true);
  journal.recordClient({ deviceId: 'acceptance-phone', releaseId: 'fixture-1' });
  journal.recordStaged(releases[1], environment);
  assert.equal(await supervisor.activateStaged(), 'updated');
  assert.equal(journal.read().current.version, versions[1]);
  journal.recordClient({ deviceId: 'acceptance-phone', releaseId: 'fixture-2' });
  journal.recordStaged(releases[2], environment);
  assert.equal(await supervisor.activateStaged(), 'rolled_back');
  assert.equal(journal.read().current.version, versions[1]);
  assert.ok(journal.read().failedVersions.includes(versions[2]));
  assert.deepEqual(acknowledgements, [versions[0], versions[1], versions[1]]);
  assert.equal(await readFile(marker, 'utf8'), 'preserve local state');
  await host.quiesce(); await host.stop();
  assert.equal(host.hasProcess, false);
  console.log(`Packaged startup, replacement and failed-start rollback passed on ${process.platform}/${process.arch}. Real daemon code used an isolated home and local relay; no provider requests or production service changes.`);
} finally {
  await host?.quiesce().catch(() => {});
  let stopped = true;
  try { await host?.stop(); } catch { stopped = false; }
  journal?.close();
  for (const socket of relay?.clients ?? []) socket.terminate();
  relay?.close(); server.closeAllConnections(); await close(server);
  if (stopped) await rm(directory, { recursive: true, force: true });
  else { console.error(`Could not prove child exit; retained ${directory}`); process.exitCode = 1; }
}
