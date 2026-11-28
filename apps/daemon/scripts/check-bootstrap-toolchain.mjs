// Build the daemon first. Uses a unique native service and synthetic signed releases.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash, generateKeyPairSync, randomUUID, sign } from 'node:crypto';
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { isAbsolute, join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { create } from 'tar';
import { prepareUpdateBootstrap } from '../dist/updates/bootstrap.js';
import { upgradeBootstrap, prepareBootstrapUpgrade, bootstrapUpgradeOperations } from '../dist/updates/bootstrapUpgrade.js';
import { UpdateJournal } from '../dist/updates/journal.js';
import { updateServicePlan } from '../dist/updates/servicePlan.js';
import { assertWindowsTaskAbsent } from '../dist/updates/windowsBootstrapService.js';
import { assertMacJobsAbsent } from '../dist/updates/macBootstrapService.js';
import { DaemonLease } from '../dist/daemonLease.js';
import { fixtureSupervisor, runBootstrapHelper } from './bootstrap-helper-acceptance.mjs';

const run = (command, args, timeout = 120_000) => execFileSync(command, args, {
  encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 1024 * 1024,
}).trim();
const json = async path => JSON.parse(await readFile(path, 'utf8'));
const save = (path, value) => writeFile(path, JSON.stringify(value, null, 2), { mode: 0o600 });
const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
const scheduler = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/schtasks.exe');
const self = resolve(process.argv[1]);

function options(f) {
  const windows = process.platform === 'win32';
  return {
    daemonDirectory: join(f.home, 'daemon'),
    servicePath: join(f.home, windows ? 'windows-updater.xml' : 'updater.plist'),
    serviceEncoding: windows ? 'utf16le' : 'utf8',
    assertUnloaded: () => windows ? assertWindowsTaskAbsent(powershell, f.task) : assertMacJobsAbsent(f.uid, [f.task]),
    definition: (node, supervisorEntry, configPath) => {
      const contents = updateServicePlan({ platform: process.platform, home: f.home, node, supervisorEntry, configPath,
        logs: join(f.home, 'logs'), uid: f.uid, userSid: f.sid, systemRoot: process.env.SystemRoot ?? 'C:\\Windows' }).contents;
      return windows ? contents : contents.replace('<key>Label</key><string>my.lucidity.updater</string>',
        `<key>Label</key><string>${f.task}</string>`);
    },
    fetch: async input => {
      const url = String(input);
      if (url === f.old.feedUrl) return new Response(await readFile(join(f.home, 'catalog.json')));
      const release = [f.old.release, f.next.release].find(r => r.runtimeArchives[`${process.platform}-${process.arch}`].archiveUrl === url);
      assert.ok(release, `Unexpected request: ${url}`);
      return new Response(await readFile(join(f.home, `${release.version}.tgz`)));
    },
  };
}

async function stage(action, file) {
  if (action === 'supervisor') return fixtureSupervisor(file);
  const f = await json(file), o = options(f);
  const request = { schema: 1, currentConfig: join(f.home, 'bootstrap.json'), previousNode: f.oldNode, candidate: f.next };
  if (action === 'prepare') {
    const prepared = await prepareUpdateBootstrap(f.old, o);
    await writeFile(o.servicePath, o.definition(f.oldNode, prepared.supervisorEntry, prepared.configPath), o.serviceEncoding);
  } else if (action === 'plan') {
    const before = await readFile(o.servicePath);
    const result = await prepareBootstrapUpgrade(request, o);
    assert.deepEqual(await prepareBootstrapUpgrade(request, o), result, 'Preparation must reuse the same recovery data');
    assert.deepEqual(await readFile(o.servicePath), before, 'Preparation must not switch a registered service');
    await save(join(f.home, 'replacement-plan.json'), result);
  } else if (action === 'upgrade' || action === 'rollback') {
    const { receiptPath, requestHash } = await json(join(f.home, 'replacement-plan.json'));
    const operations = await bootstrapUpgradeOperations(request, receiptPath, o, requestHash);
    const operation = action === 'upgrade' ? operations.replace : operations.restore;
    await operation(); await operation();
    await operations.assertPrepared(action === 'upgrade' ? 'candidate' : 'previous');
  } else if (action === 'helper-begin' || action === 'helper-finish') {
    await runBootstrapHelper(f, o, request, action);
  } else if (action === 'guard') {
    await assert.rejects(upgradeBootstrap(request, o), /unregister|unload/);
  } else throw Error('Unknown acceptance stage');
}

async function waitFor(check, description) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise(done => setTimeout(done, 250));
  }
  throw Error(`Timed out waiting for ${description}`);
}

async function acceptance(args, helper = false, helperRollback = false) {
  assert.ok(['win32', 'darwin'].includes(process.platform), 'Run on native Windows or macOS');
  const windows = process.platform === 'win32';
  assert.ok(!helper || windows, 'Native helper orchestration currently requires Windows');
  assert.equal(args.length, 4, 'Usage: check-bootstrap-toolchain.mjs OLD_NODE OLD_NPM NEW_NODE NEW_NPM');
  assert.ok(args.every(isAbsolute), 'Use absolute paths to independently provisioned Node/npm');
  const [oldNode, oldNpm, newNode, newNpm] = args;
  const versions = (node, npm) => ({ node: run(node, ['--version']), npm: run(node, [npm, '--version']) });
  const oldVersions = versions(oldNode, oldNpm), newVersions = versions(newNode, newNpm);
  assert.notEqual(oldVersions.node, newVersions.node, 'This acceptance requires different Node versions');
  assert.notEqual(oldVersions.npm, newVersions.npm, 'This acceptance requires different npm versions');
  if (windows) assert.ok(process.env.LOCALAPPDATA, 'LOCALAPPDATA is required');
  const parent = windows ? join(process.env.LOCALAPPDATA, 'LucidityAcceptance') : tmpdir();
  await mkdir(parent, { recursive: true });
  const home = await realpath(await mkdtemp(join(parent, 'bootstrap-toolchain-')));
  if (helper) {
    const script = `$ErrorActionPreference='Stop'
$sid=[System.Security.Principal.WindowsIdentity]::GetCurrent().User
$acl=New-Object System.Security.AccessControl.DirectorySecurity
$acl.SetOwner($sid); $acl.SetAccessRuleProtection($true,$false)
$acl.AddAccessRule((New-Object System.Security.AccessControl.FileSystemAccessRule($sid,'FullControl','ContainerInherit, ObjectInherit','None','Allow')))
(Get-Item -LiteralPath '${home.replaceAll("'", "''")}').SetAccessControl($acl)`;
    run(powershell, ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')]);
  }
  const sid = windows ? run(powershell, ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value']) : undefined;
  if (windows) assert.match(sid, /^S-1-5-(?:\d+-)+\d+$/);
  const uid = windows ? 0 : process.getuid();
  const task = windows ? `Lucidity-Updater-${sid}-Acceptance-${randomUUID()}` : `my.lucidity.updater.acceptance-${randomUUID()}`;
  const target = `gui/${uid}/${task}`;
  let registered = false, passed = false;
  const ready = () => {
    if (windows) return run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTask -TaskName '${task}').State`]) === 'Ready';
    const state = run('/bin/launchctl', ['print', target]);
    return /^\s*state = (?:not running|waiting|spawn scheduled)$/m.test(state) && !/^\s*pid = \d+$/m.test(state) && /^\s*last exit code = 0$/m.test(state);
  };
  const unregister = () => {
    if (windows) run(scheduler, ['/Delete', '/TN', task, '/F']);
    else run('/bin/launchctl', ['bootout', target]);
    registered = false;
  };
  try {
    await mkdir(join(home, 'logs')); await mkdir(join(home, 'daemon'));
    const marker = join(home, 'daemon/identity-and-work.json');
    const preserved = { computerId: randomUUID(), login: 'synthetic-account', queuedWork: ['one', 'two'] };
    await save(marker, preserved);
    const pkg = join(home, 'package');
    await mkdir(join(pkg, 'bin'), { recursive: true }); await mkdir(join(pkg, 'dist'));
    // This fixture proves toolchain execution, not real daemon or provider readiness.
    const supervisor = helper ? `import {pathToFileURL} from 'node:url';
const config=process.argv[2]; process.argv=[process.execPath,${JSON.stringify(self)},'--stage','supervisor',config];
await import(pathToFileURL(${JSON.stringify(self)}).href);
` : `import fs from 'node:fs'; import path from 'node:path'; import {execFileSync} from 'node:child_process';
const c=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
fs.writeFileSync(path.join(c.directory,'observed.json'),JSON.stringify({node:process.version,npm:execFileSync(process.execPath,[c.npmCli,'--version'],{encoding:'utf8'}).trim(),release:c.release.version}));
`;
    const releases = [];
    for (const version of ['0.10.0', '0.11.0']) {
      const manifest = { name: '@opencorelabs/lucidity', version, type: 'module', lucidityUpdate: { protocol: 1, stateEpoch: 1 } };
      await save(join(pkg, 'package.json'), manifest);
      await save(join(pkg, 'npm-shrinkwrap.json'), { name: manifest.name, version, lockfileVersion: 3, packages: { '': { name: manifest.name, version } } });
      await writeFile(join(pkg, 'bin/lucidity.js'), ''); await writeFile(join(pkg, 'dist/index.js'), '');
      await writeFile(join(pkg, 'dist/updateService.js'), supervisor);
      await save(join(pkg, '.lucidity-runtime.json'), { schema: 1, version, platform: `${process.platform}-${process.arch}` });
      const archive = join(home, `${version}.tgz`);
      await create({ cwd: home, file: archive, gzip: true, portable: true }, ['package']);
      const bytes = await readFile(archive);
      releases.push({ version, archiveUrl: `https://registry.npmjs.org/@opencorelabs/lucidity/-/lucidity-${version}.tgz`,
        bytes: bytes.length, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
        runtimeArchives: { [`${process.platform}-${process.arch}`]: { archiveUrl: `https://updates.example.com/${version}.tgz`,
          bytes: bytes.length, integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}` } },
        platforms: [`${process.platform}-${process.arch}`], nodeMinimum: '22.13.0', updateProtocol: 1, stateEpoch: 1 });
    }
    const pair = generateKeyPairSync('ed25519');
    const old = { schema: 1, directory: home, channel: 'internal', feedUrl: 'https://updates.example.com/acceptance.json',
      keys: { test: pair.publicKey.export({ type: 'spki', format: 'pem' }).toString() }, release: releases[0], npmCli: oldNpm, pollSeconds: 300 };
    const f = { home, sid, uid, task, oldNode, old, next: { ...old, npmCli: newNpm, release: releases[1] },
      intent: randomUUID(), helperRollback, oldVersions, newVersions };
    const file = join(home, 'fixture.json'); await save(file, f);
    const catalog = { schema: 2, channel: 'internal', sequence: 1, issuedAt: new Date(Date.now() - 1000).toISOString(),
      expiresAt: new Date(Date.now() + 3600_000).toISOString(), minimumVersion: releases[0].version,
      withdrawnVersions: [], distributionPaused: false, serverProtocols: [1], rollout: { percent: 100, salt: 'test' }, clients: [],
      daemons: releases.map(artifact => ({ artifact, clientProtocols: [1], serverProtocols: [1], features: [] })) };
    const publish = async () => {
      const payload = Buffer.from(JSON.stringify(catalog));
      await save(join(home, 'catalog.json'), { keyId: 'test', payload: payload.toString('base64'), signature: sign(null, payload, pair.privateKey).toString('base64') });
    };
    await publish();
    const child = (node, action) => run(node, [self, '--stage', action, file], action.startsWith('helper-') ? 300_000 : 120_000);
    child(oldNode, 'prepare');
    if (helper) {
      new DaemonLease(join(home, 'daemon')).close();
      child(newNode, 'plan');
      console.log(child(newNode, 'helper-begin'));
      console.log(child(newNode, 'helper-finish'));
      await options(f).assertUnloaded();
      assert.deepEqual(await json(marker), preserved);
      console.log(JSON.stringify({ passed: true, platform: process.platform, helper: true, rollback: helperRollback,
        oldVersions, newVersions, checks: ['real scheduled supervisors', 'authenticated drain/shutdown/resume',
          'private paths and both ownership leases', 'real migration callbacks', 'lost reply and fresh helper process',
          helperRollback ? 'candidate rejection and rollback' : 'forward completion', 'fixture identity/work preservation'] }));
      passed = true;
      return;
    }
    const servicePath = options(f).servicePath;
    const original = await readFile(servicePath);
    const snapshot = () => { const j = new UpdateJournal(join(home, 'journal'), { ...old.release, channel: old.channel }); try { return j.read(); } finally { j.close(); } };
    const before = snapshot();
    async function launch(expected) {
      await options(f).assertUnloaded();
      await rm(join(home, 'observed.json'), { force: true });
      // No overwrite switch, and the unique task never names the installed updater.
      if (windows) run(scheduler, ['/Create', '/TN', task, '/XML', servicePath]);
      else run('/bin/launchctl', ['bootstrap', `gui/${uid}`, servicePath]);
      registered = true;
      child(newNode, 'guard');
      // Planning is safe while the old/candidate service remains registered.
      // Its saved hash is reused by a fresh process for every effect/retry.
      child(newNode, 'plan');
      if (windows) run(scheduler, ['/Run', '/TN', task]);
      await waitFor(async () => { try { return (await json(join(home, 'observed.json'))).release === expected.release; } catch { return false; } }, 'fixture output');
      await waitFor(ready, 'normal service exit');
      assert.deepEqual(await json(join(home, 'observed.json')), expected);
      if (windows) assert.equal(run(powershell, ['-NoProfile', '-NonInteractive', '-Command', `(Get-ScheduledTaskInfo -TaskName '${task}').LastTaskResult`]), '0');
      unregister();
      await options(f).assertUnloaded();
    }
    await launch({ ...oldVersions, release: releases[0].version });
    child(newNode, 'rollback'); // Abort before downloading or switching candidate.
    assert.deepEqual(await readFile(servicePath), original);
    assert.deepEqual(snapshot(), before);
    await launch({ ...oldVersions, release: releases[0].version });
    catalog.sequence++; await publish();
    child(newNode, 'upgrade');
    await launch({ ...newVersions, release: releases[1].version });
    const migrated = snapshot();
    assert.equal(migrated.checkpoint.sequence, 2);
    for (const key of ['current', 'previous', 'pending', 'clients', 'doctor', 'failedVersions']) assert.deepEqual(migrated[key], before[key]);
    child(newNode, 'rollback');
    assert.deepEqual(await readFile(servicePath), original, 'Rollback restores exact service bytes (including the Windows BOM)');
    await launch({ ...oldVersions, release: releases[0].version });
    assert.deepEqual(snapshot(), migrated, 'Rollback preserves journal and replay protection');
    assert.deepEqual(await json(marker), preserved);
    console.log(JSON.stringify({ passed: true, platform: process.platform, oldVersions, newVersions, checks: ['native service launch before/after/rollback', 'registered service rejection', 'recovery preparation while registered', 'abort before candidate preparation', 'intent-bound migration and rollback in fresh processes', 'idempotent upgrade/rollback', 'exact service restoration', 'journal and synthetic state preservation'] }, null, 2));
    passed = true;
  } finally {
    if (registered) {
      // Never force-terminate an uncertain fixture, or erase its diagnostics.
      await waitFor(ready, `service ${task} to exit; diagnostics retained at ${home}`);
      unregister();
    }
    if (passed) await rm(home, { recursive: true, force: true });
    else console.error(`Retained acceptance files at ${home}`);
  }
}

if (process.argv[2] === '--stage') await stage(process.argv[3], process.argv[4]);
else if (process.argv[2] === '--helper') {
  await acceptance(process.argv.slice(3), true);
  await acceptance(process.argv.slice(3), true, true);
}
else await acceptance(process.argv.slice(2));
