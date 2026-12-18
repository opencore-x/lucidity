import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync, sign } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, writeFile, rm, realpath } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { activeShellAcceptance } from './managed-active-work.mjs';
import { activeAiAcceptance } from './managed-ai-work.mjs';
import { acceptanceCredentials } from './managed-ai-auth.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const npmCli = process.env.TEST_NPM_CLI ?? process.env.npm_execpath;
assert.ok(npmCli?.endsWith('npm-cli.js'), 'Run with npm or set TEST_NPM_CLI');
const sourceManifest = JSON.parse(await readFile(join(root, 'npm/package.json'), 'utf8'));
const activeAi = process.argv.includes('--active-ai');
const activeWork = activeAi || process.argv.includes('--active-work');
const provider = process.env.TEST_AI_PROVIDER ?? 'codex';
assert.ok(['codex', 'claude'].includes(provider), 'TEST_AI_PROVIDER must be codex or claude');
const authFile = provider === 'claude' ? process.env.TEST_CLAUDE_AUTH_FILE : process.env.TEST_CODEX_AUTH_FILE;
assert.ok(!activeAi || authFile, `--active-ai requires TEST_${provider.toUpperCase()}_AUTH_FILE`);
const fixtureAuth = activeAi ? acceptanceCredentials(provider, await readFile(authFile, 'utf8')) : undefined;
const connectionLoss = process.argv.includes('--connection-loss');
const coldRestart = process.argv.includes('--cold-restart');
const controlLoss = process.argv.includes('--control-loss');
assert.ok(!connectionLoss || activeWork, '--connection-loss requires --active-work or --active-ai');
assert.ok(!controlLoss || activeAi, '--control-loss requires --active-ai');
const args = process.argv.slice(2).filter(arg => !['--active-work', '--connection-loss', '--active-ai', '--cold-restart', '--control-loss'].includes(arg));
assert.ok(args.length <= 1 && !args[0]?.startsWith('--'), 'Usage: verify-managed-runtime.mjs [ARCHIVE] [--active-work | --active-ai] [--connection-loss] [--cold-restart] [--control-loss]');
const archive = resolve(args[0] ?? join(root, `dist/npm-managed/opencorelabs-lucidity-${sourceManifest.version}.tgz`));
const parent = process.platform === 'win32' ? join(process.env.LOCALAPPDATA, 'LucidityAcceptance') : tmpdir();
await mkdir(parent, { recursive: true });
const directory = await realpath(await mkdtemp(join(parent, 'lucidity-packaged-update-')));
const home = join(directory, 'home'), state = join(home, '.lucidity'), store = join(directory, 'runtimes');
const providerHome = join(home, provider === 'claude' ? '.claude' : '.codex');
const isolatedAuth = join(providerHome, provider === 'claude' ? '.credentials.json' : 'auth.json');
let host, journal, relay, active, activation, passed = false;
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
  const { uuidv7 } = require('uuidv7');
  await mkdir(state, { recursive: true });
  if (activeAi) {
    await mkdir(providerHome, { mode: 0o700 });
    await writeFile(isolatedAuth, fixtureAuth, { mode: 0o600, flag: 'wx' });
  }
  const workspace = join(directory, 'workspace'); await mkdir(workspace);
  execFileSync('git', ['init', '--quiet', workspace]);
  if (activeAi) {
    await writeFile(join(workspace, 'README.md'), 'Disposable AI queue acceptance workspace.\n');
    execFileSync('git', ['-C', workspace, 'add', 'README.md']);
    execFileSync('git', ['-C', workspace, '-c', 'user.name=Lucidity Acceptance', '-c', 'user.email=acceptance@example.invalid', 'commit', '--quiet', '-m', 'Initialize acceptance fixture']);
  }
  await listen(server);
  const port = server.address().port;
  const chat = createServer(); await listen(chat); const chatPort = chat.address().port; await close(chat);
  const key = 'luc_packaged_acceptance_not_a_real_credential';
  await writeFile(join(state, 'config.json'), JSON.stringify({ apiUrl: `http://127.0.0.1:${port}`, apiKey: key,
    machineName: 'Packaged update acceptance', delivery: 'stdout', scheduledWork: false, weeklyReview: false,
    ...(activeAi ? { codeProvider: provider, chatProvider: provider } : {}),
    repos: [{ id: 'acceptance', path: workspace }], repoRoots: [], allowInPlace: true,
    capabilities: { tasks: false, memory: false, connected: false }, chatPort }), { mode: 0o600 });
  const marker = join(state, 'acceptance-preserve.txt'); await writeFile(marker, 'preserve local state');
  // Scope the JS home lookup to this child only, without changing HOME or the live daemon.
  // Shell mode submits a controlled command; AI mode explicitly opts into two provider turns.
  const preload = join(directory, 'isolated-home.mjs');
  await writeFile(preload, `import os from 'node:os';\nimport { syncBuiltinESMExports } from 'node:module';\nos.homedir = () => ${JSON.stringify(home)};\nsyncBuiltinESMExports();\n`);
  const acknowledgements = [];
  const replies = new Map(), events = new Map();
  let connection;
  relay = new WebSocketServer({ server });
  relay.on('connection', (socket, request) => {
    assert.equal(request.headers.authorization, `Bearer ${key}`);
    connection = socket;
    const query = new URL(request.url, 'http://localhost').searchParams;
    let registered;
    socket.on('message', (raw) => {
      const frame = JSON.parse(String(raw));
      if (frame.requestId) { replies.set(frame.requestId, frame);
        if (activeAi) { const list = events.get(frame.requestId) ?? []; list.push(frame); events.set(frame.requestId, list); }
      }
      if (frame.type === 'computer_hello') {
        assert.equal(frame.id, query.get('device'));
        assert.ok(frame.runtime.features.includes('ask'));
        registered = frame.id;
      }
      if (frame.type === 'daemon_update_probe') {
        assert.ok(registered, 'computer hello must precede readiness');
        acknowledgements.push(frame.version);
        socket.send(JSON.stringify({ ...frame, type: 'daemon_update_ready',
          ...(query.get('registration') === 'routed' ? { computerId: registered } : {}) }));
      } else if (frame.t === 'ka') socket.send('{"t":"kb"}');
    });
  });
  const disconnectRelay = async () => {
    const previous = connection, probes = acknowledgements.length;
    assert.ok(previous, 'A connected fixture relay is required');
    previous.terminate();
    const deadline = Date.now() + 15_000;
    while (Date.now() < deadline) {
      if (connection !== previous && acknowledgements.length > probes && connection.readyState === 1) return;
      await delay(25);
    }
    throw Error('Packaged daemon did not reconnect and acknowledge the local relay');
  };
  const packageDir = join(directory, 'source'); await mkdir(packageDir);
  await extract({ file: archive, cwd: packageDir, strict: true });
  const pkg = join(packageDir, 'package');
  // Dependency installation belongs to fixture assembly, never the managed installer.
  execFileSync(process.execPath, [npmCli, 'ci', '--prefix', pkg, '--install-links=false', '--ignore-scripts', '--no-audit', '--no-fund', '--omit=dev',
    '--registry=https://registry.npmjs.org/', `--cache=${join(directory, 'cache')}`, `--userconfig=${userConfig}`, `--globalconfig=${globalConfig}`],
    { stdio: 'pipe', timeout: 5 * 60_000, maxBuffer: 1024 * 1024 });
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
    await writeFile(join(pkg, '.lucidity-runtime.json'), JSON.stringify({ schema: 1, version, platform: `${process.platform}-${process.arch}` }));
    const path = join(directory, `${version}.tgz`);
    await create({ cwd: packageDir, file: path, gzip: true, portable: true, follow: true,
      filter: name => !name.split('/').some(part => part === '.bin' || part === '.npmrc') }, ['package']);
    const bytes = await readFile(path);
    const release = { version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
      integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`, bytes: bytes.length,
      platforms: [`${process.platform}-${process.arch}`], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: original.lucidityUpdate.stateEpoch };
    release.runtimeArchives = { [`${process.platform}-${process.arch}`]: {
      archiveUrl: `https://updates.example.com/${version}.tgz`, bytes: bytes.length, integrity: release.integrity,
    } };
    await prepareDaemonRuntime(release, store, { npmCli: join(directory, 'must-not-run-npm.js'), fetch: async url => {
      assert.equal(String(url), release.runtimeArchives[`${process.platform}-${process.arch}`].archiveUrl);
      return new Response(bytes);
    } });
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
  const createHost = () => new ProcessRuntimeHost({
    assertStopped: () => { const lease = new DaemonLease(state); lease.close(); },
    resolveRuntime: async (version) => ({
      ...await preparedDaemonRuntime(store, releases.find((release) => release.version === version)),
      env: { CODEX_HOME: join(home, '.codex'), CLAUDE_CONFIG_DIR: join(home, '.claude'),
        ANTHROPIC_API_KEY: undefined, OPENAI_API_KEY: undefined, CLAUDE_CODE_OAUTH_TOKEN: undefined },
    }),
    execArgv: ['--import', pathToFileURL(preload).href], startupTimeoutMs: 30_000, drainTimeoutMs: activeAi ? 240_000 : undefined,
  });
  host = createHost();
  // Exercise real packaged startup, relay readiness, shutdown and persisted state.
  // Default mode never opens admission. Active modes exercise shell or opted-in AI work.
  const pausedHost = { start: (version) => host.start(version), stop: () => host.stop(), quiesce: () => host.quiesce(), resume: async () => {} };
  const phases = [];
  let supervisor = new UpdateSupervisor(journal, activeWork ? host : pausedHost, {
    environment, onStatus: status => phases.push(status.phase),
  });
  await supervisor.boot(); assert.equal(host.ready, true);
  if (activeWork) active = await (activeAi ? activeAiAcceptance : activeShellAcceptance)({ workspace, provider, uuidv7, replies, events, socket: () => connection });
  if (connectionLoss) await active.reconnect(disconnectRelay);
  if (controlLoss) {
    active.beforeControlLoss();
    // Test-only fault injection into the packaged host's inherited IPC. The
    // fixture parent stays alive; this is not an OS crash or a forced AI stop.
    const orphan = host;
    assert.ok(orphan.child?.connected, 'Packaged host must expose a connected child for fault injection');
    const disconnectedChild = orphan.child;
    disconnectedChild.once('exit', (code, signal) => console.log(`Disconnected daemon exit: code=${code} signal=${signal}`));
    disconnectedChild.once('close', (code, signal) => console.log(`Disconnected daemon streams closed: code=${code} signal=${signal}`));
    orphan.child.disconnect();
    const replacement = createHost();
    await assert.rejects(replacement.start(versions[0]), /already running/,
      'An orphan with active work must keep its ownership lock');
    await active.duringControlLoss();
    const deadline = Date.now() + 30_000;
    while (orphan.hasProcess && Date.now() < deadline) await delay(25);
    assert.equal(orphan.hasProcess, false, `The orphan must drain and exit before replacement (exitCode=${disconnectedChild.exitCode}, signalCode=${disconnectedChild.signalCode})`);
    await orphan.stop();
    host = replacement;
    supervisor = new UpdateSupervisor(journal, host, { environment, onStatus: status => phases.push(status.phase) });
    await supervisor.boot();
    await active.afterUpdate();
    console.log('Supervisor IPC loss drained active AI work, preserved its queued continuation and prevented an overlapping daemon.');
  }
  journal.recordClient({ deviceId: 'acceptance-phone', releaseId: 'fixture-1' });
  journal.recordStaged(releases[1], environment);
  activation = supervisor.activateStaged();
  void activation.catch(() => {}); // Observed again below, after the active-work assertions.
  if (active && !controlLoss) await active.duringUpdate(activation, phases);
  assert.equal(await activation, 'updated');
  assert.equal(journal.read().current.version, versions[1]);
  if (connectionLoss) await disconnectRelay();
  if (active) await active.afterUpdate();
  journal.recordClient({ deviceId: 'acceptance-phone', releaseId: 'fixture-2' });
  journal.recordStaged(releases[2], environment);
  assert.equal(await supervisor.activateStaged(), 'rolled_back');
  assert.equal(journal.read().current.version, versions[1]);
  assert.ok(journal.read().failedVersions.includes(versions[2]));
  assert.deepEqual(acknowledgements, [versions[0], ...(connectionLoss ? [versions[0]] : []),
    ...(controlLoss ? [versions[0]] : []), versions[1], ...(connectionLoss ? [versions[1]] : []), versions[1]]);
  assert.equal(await readFile(marker, 'utf8'), 'preserve local state');
  if (active) await active.afterUpdate();
  await host.quiesce(); await host.stop();
  assert.equal(host.hasProcess, false);
  if (coldRestart) {
    // Close the journal and discard all supervisor/host objects. This checks
    // persisted recovery with a new daemon process, not a physical OS reboot.
    const saved = journal.read();
    journal.close();
    journal = new UpdateJournal(join(directory, 'journal'), { version: versions[0], stateEpoch: original.lucidityUpdate.stateEpoch, channel: 'internal' });
    assert.deepEqual(journal.read(), saved, 'Reopening must preserve the accepted catalog, clients, selected runtime and failed versions');
    host = createHost();
    const restartedHost = activeWork ? host : { start: version => host.start(version), stop: () => host.stop(), quiesce: () => host.quiesce(), resume: async () => {} };
    const restarted = new UpdateSupervisor(journal, restartedHost, { environment });
    assert.equal(await restarted.boot(), 'started');
    assert.equal(acknowledgements.at(-1), versions[1]);
    assert.equal(journal.read().current.version, versions[1]);
    assert.ok(journal.read().failedVersions.includes(versions[2]));
    assert.equal(await readFile(marker, 'utf8'), 'preserve local state');
    if (active) await active.afterUpdate();
    await host.quiesce(); await host.stop();
    assert.equal(host.hasProcess, false);
    console.log('Cold supervisor/journal recreation preserved the healthy runtime, failed-version exclusion and saved work receipts. OS reboot remains a separate check.');
  }
  if (connectionLoss) console.log('Relay disconnect/reconnect preserved active work and saved completion receipts across replacement.');
  if (activeAi) console.log('Real-provider queue acceptance passed; isolated account state, synthetic versions and local relay.');
  else console.log(`Packaged startup, replacement and failed-start rollback passed on ${process.platform}/${process.arch}. ${activeWork ? 'Active shell drain, admission blocking and persisted duplicate suppression passed.' : 'Work stayed paused.'} Real daemon code used an isolated home and local relay; no AI requests or production service changes.`);
  passed = true;
} catch (error) {
  console.error('Acceptance failed:', error);
  throw error;
} finally {
  await active?.release();
  await activation?.catch(() => {});
  await host?.quiesce().catch(() => {});
  let stopped = true;
  try { await host?.stop(); } catch { stopped = false; }
  if (activeAi) await rm(isolatedAuth, { force: true });
  journal?.close();
  for (const socket of relay?.clients ?? []) socket.terminate();
  relay?.close(); server.closeAllConnections(); await close(server);
  if (stopped && passed) await rm(directory, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 });
  else if (stopped) console.error(`Retained failed acceptance diagnostics at ${directory}`);
  else { console.error(`Could not prove child exit; retained ${directory}`); process.exitCode = 1; }
}
