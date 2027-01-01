import assert from 'node:assert/strict';
import { execFile, execFileSync, fork } from 'node:child_process';
import { generateKeyPairSync } from 'node:crypto';
import { once } from 'node:events';
import { copyFile, lstat, mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { DaemonLease } from '../dist/daemonLease.js';
import { readUpdateBootstrap } from '../dist/updates/bootstrapConfig.js';
import { publishHandoverControl, readHandoverControl } from '../dist/updates/handoverDiscovery.js';
import { createHandoverShutdown } from '../dist/updates/handoverShutdown.js';
import { registerUpdateService } from '../dist/updates/registerService.js';
import { createUpdateServiceLifetime } from '../dist/updates/serviceLifetime.js';
import { stoppedOwnership } from '../dist/updates/stoppedOwnership.js';
import { assertWindowsTaskAbsent } from '../dist/updates/windowsBootstrapService.js';
import { enableWindowsDesktopHandover } from '../dist/updates/windowsDesktopHandover.js';
import { stopWindowsManagedSupervisor } from '../dist/updates/windowsManagedShutdown.js';
import { windowsUpdateServicePlan } from '../dist/updates/windowsService.js';
import { windowsTaskTeardown } from '../dist/updates/windowsTaskRegistration.js';
import { desktopRehearsalEnv } from '../../../scripts/desktop-release/rehearsal/page.mjs';
import { windowsAcceptanceScopeArgs, windowsAcceptanceScratchArgs } from '../../../scripts/desktop-release/windows-acceptance-cleanup.mjs';
import { inventoryInspection } from '../../../scripts/desktop-release/windows-acceptance-inventory.mjs';
import { fileDigest } from '../../../scripts/desktop-release/runtime-artifacts.mjs';

const run = promisify(execFile);
const scriptPath = fileURLToPath(import.meta.url);
const progressName = 'fixture-supervisor-stage';
const progress = new Set(['entry loaded', 'supervisor loaded', 'supervisor lease held', 'daemon ready',
  'bootstrap rejected', 'checking eligibility', 'eligibility declined', 'eligibility failed',
  'publishing control', 'publication failed', 'control published']);

// Called by the scheduled fixture entry copied into the prepared-runtime tree.
// The child uses a real lease and IPC exit, with no relay or account activity.
export async function fixtureSupervisor(configPath) {
  const managed = dirname(configPath), daemonDirectory = dirname(managed), home = dirname(daemonDirectory);
  const mark = stage => writeFile(join(managed, progressName), stage);
  await mark('supervisor loaded');
  const owner = new DaemonLease(join(managed, 'journal', 'owner'));
  await mark('supervisor lease held');
  const child = fork(scriptPath, ['--fixture-child', daemonDirectory], { stdio: ['ignore', 'ignore', 'ignore', 'ipc'] });
  const exited = once(child, 'exit');
  // Node includes the optional IPC handle after the message payload.
  const [message] = await Promise.race([once(child, 'message'), exited]);
  assert.equal(message, 'ready');
  await mark('daemon ready');
  let draining;
  const drain = () => draining ??= (async () => {
    child.send('drain');
    assert.deepEqual(await exited, [0, null]);
  })();
  const lifetime = createUpdateServiceLifetime({
    publishControl: () => publishHandoverControl(join(managed, 'handover-control'), handover),
    stopPolling() {}, stopConnection() {}, stopService: drain, closeJournal: () => owner.close(),
  });
  const handover = createHandoverShutdown({ prepareHandover: drain, async cancelHandover() { throw Error('Unexpected cancel'); } },
    lifetime.stop, () => { process.exitCode = 1; });
  let failure = 'bootstrap rejected';
  try {
    let published = false;
    const config = readUpdateBootstrap(configPath);
    failure = 'eligibility failed';
    await mark('checking eligibility');
    await enableWindowsDesktopHandover(config, {
      platform: process.platform, arch: process.arch, home, daemonDirectory, configPath,
      entry: process.argv[1], node: process.execPath, systemRoot: process.env.SystemRoot,
    }, async () => {
      failure = 'publication failed';
      await mark('publishing control');
      await lifetime.enableHandoverControl();
      published = true;
    });
    await mark(published ? 'control published' : 'eligibility declined');
    if (!published) {
      await lifetime.stop();
      process.exitCode = 1;
    }
  } catch {
    try { await mark(failure); }
    finally { await lifetime.stop(); }
    process.exitCode = 1;
  }
}

async function prepareFixture(home) {
  const daemonDirectory = join(home, '.lucidity'), managed = join(daemonDirectory, 'managed');
  const release = { version: '0.20.0', stateEpoch: 1, updateProtocol: 1, nodeMinimum: '22.13.0', platforms: ['win32-x64'],
    archiveUrl: 'https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-0.20.0.tgz', integrity: `sha512-${'A'.repeat(86)}==`, bytes: 1 };
  const runtime = join(managed, 'runtimes', release.version, 'runtime');
  const entry = join(runtime, 'dist', 'updateService.js');
  await mkdir(dirname(entry), { recursive: true });
  await mkdir(join(runtime, 'bin'));
  const contents = `import { writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
const probe = process.argv[3] === '--fixture-import-check';
if (!probe) await writeFile(join(dirname(process.argv[2]), '${progressName}'), 'entry loaded');
const { fixtureSupervisor } = await import(${JSON.stringify(import.meta.url)});
if (typeof fixtureSupervisor !== 'function') throw Error('Missing fixture supervisor');
if (!probe) await fixtureSupervisor(process.argv[2]);
`;
  await writeFile(entry, contents);
  await writeFile(join(runtime, 'dist', 'index.js'), '');
  await writeFile(join(runtime, 'bin', 'lucidity.js'), '');
  const { version } = release, name = '@opencorelabs/lucidity';
  await writeFile(join(runtime, '.lucidity-release.json'), JSON.stringify(release));
  await writeFile(join(runtime, 'package.json'), JSON.stringify({ name, version, type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } }));
  await writeFile(join(runtime, 'npm-shrinkwrap.json'), JSON.stringify({ name, version, lockfileVersion: 3, packages: { '': { name, version } } }));
  const digest = file => stat(file).then(info => fileDigest(file, 'sha256', 'hex', info.size));
  const keys = { fixture: generateKeyPairSync('ed25519').publicKey.export({ format: 'pem', type: 'spki' }) };
  const raw = JSON.stringify({ schema: 1, platform: 'win32-x64', bootstrap: { release }, files: {
    'node.exe': await digest(process.execPath), 'lucidity/dist/updateService.js': await digest(entry),
  } });
  const staging = join(home, 'manifest.json');
  await writeFile(staging, raw);
  const manifestSha256 = await digest(staging);
  const bundle = join(daemonDirectory, 'desktop-bootstrap', manifestSha256);
  await mkdir(bundle, { recursive: true });
  const node = join(bundle, 'node.exe');
  await copyFile(process.execPath, node);
  await copyFile(staging, join(bundle, basename(staging)));
  const logs = join(daemonDirectory, 'logs'), configPath = join(managed, 'bootstrap.json');
  await mkdir(logs);
  await writeFile(configPath, JSON.stringify({ schema: 1, directory: managed, bundledRuntime: { directory: bundle, manifestSha256 },
    npmCli: join(bundle, 'npm', 'bin', 'npm-cli.js'), channel: 'internal', keys, release,
    feedUrl: 'https://api.lucidity.my/computer-releases/catalogs/internal.json' }));
  return { daemonDirectory, managed, entry, node, logs, configPath };
}

async function until(check, failure) {
  const deadline = Date.now() + 60_000;
  do {
    if (await check()) return;
    await delay(250);
  } while (Date.now() < deadline);
  throw Error(failure);
}

async function diagnosePublication(task, managed, logs) {
  const state = await task.inspect().catch(() => undefined);
  if (state?.version === 'previous') console.log(`Windows handover fixture matching task ${state.running ? 'running' : 'idle'}`);
  else console.log('Windows handover fixture task state unverified');
  const marker = join(managed, progressName);
  const info = await lstat(marker).catch(() => undefined);
  if (info?.isFile() && info.nlink === 1 && info.size <= 64 && await realpath(marker) === marker) {
    const stage = await readFile(marker, 'utf8');
    if (progress.has(stage)) console.log(`Windows handover fixture checkpoint ${stage}`);
  } else console.log('Windows handover fixture supervisor checkpoint absent');
  for (const [label, file] of [['launcher', 'updater-launch-error.log'], ['supervisor stderr', 'updater.err.log']]) {
    const info = await lstat(join(logs, file)).catch(() => undefined);
    if (info?.isFile() && info.size > 0) console.log(`Windows handover fixture ${label} log nonempty`);
  }
}

async function fixture() {
  const env = process.env;
  assert(process.platform === 'win32' && process.arch === 'x64' && env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    env.GITHUB_REPOSITORY === 'opencore-x/lucidity' && env.GITHUB_EVENT_NAME === 'pull_request');
  const systemRoot = await realpath(env.SystemRoot), home = await realpath(await mkdtemp(join(env.RUNNER_TEMP, 'windows-handover-')));
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const userSid = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
    '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'], { encoding: 'utf8', timeout: 10_000 }).trim();
  const name = `Lucidity-Updater-${userSid}`;
  await assertWindowsTaskAbsent(powershell, name);
  execFileSync(powershell, windowsAcceptanceScratchArgs(home, userSid), { timeout: 15_000, stdio: 'pipe' });
  const { daemonDirectory, managed, entry, node, logs, configPath } = await prepareFixture(home);
  // Use the same retained Node and generated entry. This path only imports the
  // module. The scheduler still has to launch, drain, exit and clean up normally.
  const importVerified = await run(node, [entry, configPath, '--fixture-import-check'], {
    cwd: home, env: desktopRehearsalEnv(), timeout: 15_000, windowsHide: true, maxBuffer: 4096,
  }).then(() => true, () => false);
  console.log(`Windows handover fixture standalone entry import ${importVerified ? 'verified' : 'failed'}`);
  const plan = windowsUpdateServicePlan({ home, node, supervisorEntry: entry, configPath, logs, userSid, systemRoot });
  const launcher = Buffer.from(plan.supportFiles[0].contents, 'utf16le').toString('base64');
  const withStoppedOwnership = () => stoppedOwnership({ directory: managed, daemonDirectory,
    async assertProcessesExited() {
      await run(powershell, windowsAcceptanceScopeArgs(inventoryInspection, { root: home, daemon: daemonDirectory, launcher }),
        { timeout: 25_000, windowsHide: true, maxBuffer: 16_384 });
    },
  });
  const task = windowsTaskTeardown({ sid: userSid, name, previous: plan.contents, systemRoot,
    async withStoppedOwnership(operation) { return (await withStoppedOwnership())(operation); } });
  await registerUpdateService(plan);
  const state = await task.inspect();
  assert.deepEqual(state, { version: 'previous', running: false });
  execFileSync(plan.start.command, plan.start.args, { timeout: 30_000, stdio: 'pipe' });
  console.log('Windows handover fixture task start acknowledged');
  const control = join(managed, 'handover-control');
  try {
    await until(async () => {
      try { await readHandoverControl(control); return true; }
      catch (error) { if (error.code !== 'ENOENT') throw error; return false; }
    }, 'Windows handover fixture never published');
  } catch (error) {
    await diagnosePublication(task, managed, logs).catch(() => console.log('Windows handover fixture diagnostics incomplete'));
    throw error;
  }
  assert.deepEqual(await task.inspect(), { version: 'previous', running: true });
  const proveStopped = await withStoppedOwnership();
  console.log('Windows handover fixture verified private control and active task');
  await stopWindowsManagedSupervisor(managed, { inspect: task.inspect, assertStopped: () => proveStopped(async () => {}) });
  console.log('Windows handover fixture verified task exit and both ownership leases');
  await task.detach();
  await assertWindowsTaskAbsent(powershell, name);
  await assert.rejects(readHandoverControl(control), { code: 'ENOENT' });
  await rm(home, { recursive: true });
  console.log('Windows handover fixture cleanup verified');
}

if (process.argv[1] === scriptPath) {
  if (process.argv[2] === '--fixture-child') {
    const lease = new DaemonLease(process.argv[3]);
    process.once('message', message => {
      assert.equal(message, 'drain');
      lease.close();
      process.disconnect();
    });
    process.send('ready');
  } else await fixture().catch(() => {
    console.error('Windows handover fixture failed.');
    process.exitCode = 1;
  });
}
