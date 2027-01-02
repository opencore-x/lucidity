import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { windowsTesterProduct } from './installer-config.mjs';
import { runWindowsFreshScenario, runWindowsReadinessScenario, runWindowsUpgradeScenario }
  from '../../../scripts/desktop-release/native-acceptance-windows.mjs';
import { approve, emptyAccount, redeem } from '../../../scripts/desktop-release/rehearsal/flow.mjs';
import { assertTesterRegistration, assertWindowsAcceptanceTree, runWindowsAcceptanceScope, uninstallWindowsTester,
  windowsAcceptancePaths, windowsAcceptancePowerShellEnv,
  windowsAcceptanceModuleArgs, windowsAcceptanceScopeArgs, windowsAcceptanceScratchArgs, withWindowsAcceptanceCleanup }
  from '../../../scripts/desktop-release/windows-acceptance-cleanup.mjs';
import { parseWindowsRegistryInventory, registryInspection, registryPhases }
  from '../../../scripts/desktop-release/windows-acceptance-registry.mjs';
import { inspectShortcut, shortcutInspection, shortcutPhases } from '../../../scripts/desktop-release/windows-acceptance-shortcuts.mjs';
import { inventoryFunctions, inventoryInspection, inventoryPhases } from '../../../scripts/desktop-release/windows-acceptance-inventory.mjs';

const temp = 'D:\\Runner scratch';
const home = 'C:\\Users\\Runner';
const root = temp + '\\windows-acceptance-fixture';
const paths = windowsAcceptancePaths(temp, home, root);
const tester = '672c4d75-c14f-5fad-841b-2676ea5f1800';
const stable = '38c2a03a-a9fd-5d42-a6ca-6265d5659d4d';
const version = '0.8.0';
const input = { directory: temp, installer: { name: 'tester.exe', size: 1, sha512: 'fixture' } };
const registry = (version, layout = paths) => {
  const command = `"${layout.uninstaller}" /currentuser`;
  return [
    { kind: 'install', app: tester, user: true, location: layout.app, shortcut: windowsTesterProduct },
    { kind: 'uninstall', app: tester, user: true, name: windowsTesterProduct, version, command, quiet: command + ' /S' },
  ];
};

function fixture(layout = paths) {
  const events = [];
  const dirs = new Set([layout.root]);
  const state = { rows: [], digest: 'owned', task: 'absent', running: false, process: false, linked: false };
  const ops = {
    registry: async () => state.rows,
    exists: async path => dirs.has(path),
    async assertTaskAbsent() { assert.equal(state.task, 'absent', 'existing updater task'); },
    async assertShortcuts() { assert(!state.foreignShortcut, 'foreign Tester shortcut'); },
    async assertAppExited() { assert(!state.process, 'app is still using the scope'); },
    async assertProcessesExited() { assert(!state.process, 'process is still using the scope'); },
    async assertOwnedTrees() { assert(!state.linked, 'unsafe acceptance root'); },
    async install({ installer }) {
      events.push('install');
      dirs.add(layout.app);
      dirs.add(layout.profile);
      const installedVersion = { 'baseline.exe': '0.7.0', 'reviewed-baseline.exe': '0.7.1' }[installer.name] ?? version;
      state.rows = registry(installedVersion, layout);
      return layout.executable;
    },
    installerDigest: async () => state.digest,
    async ownedUpdater() {
      return {
        async inspect() {
          assert.notEqual(state.task, 'foreign', 'foreign updater task');
          return { version: state.task, running: state.running };
        },
        async detach() { events.push('detach'); state.task = 'absent'; },
      };
    },
    async uninstall() { events.push('uninstall'); dirs.delete(layout.app); state.rows = []; },
    async remove(root) {
      events.push(root === layout.daemon ? 'daemon' : 'scratch');
      if (root === layout.root) dirs.delete(layout.profile);
      dirs.delete(root);
    },
  };
  const pair = async scope => {
    dirs.add(layout.daemon);
    state.task = 'previous';
    await scope.recordUpdater({ daemon: '0.20.0', seal: 'f'.repeat(64) });
  };
  return { ops, state, dirs, events, pair };
}

test('checks exact per-user Tester registration and isolated Windows roots', () => {
  assertTesterRegistration(registry(version), paths, version);
  for (const [index, change] of [
    [0, { location: paths.app + '2' }], [0, { user: false }], [0, { menu: '..' }],
    [1, { quiet: `"${paths.uninstaller}" /allusers /S` }],
    [1, { command: `"${paths.uninstaller}" /currentuser /S` }],
    [1, { version: '0.7.0' }], [1, { app: 'other' }],
  ]) {
    const rows = registry(version);
    Object.assign(rows[index], change);
    assert.throws(() => assertTesterRegistration(rows, paths, version), /registration/);
  }
  for (const foreign of [root + '\\child', root.replace('windows-acceptance-', ''), temp + '\\..\\windows-acceptance-fixture']) {
    assert.throws(() => windowsAcceptancePaths(temp, home, foreign));
  }
});

test('PowerShell resolves only the canonical system modules and omits inherited hooks and credentials', async () => {
  const systemRoot = 'C:\\Windows';
  const modules = systemRoot + '\\System32\\WindowsPowerShell\\v1.0\\Modules';
  const source = { PSModulePath: 'C:\\Users\\Runner\\Modules', WINDIR: 'C:\\other', SystemRoot: 'C:\\other',
    NODE_OPTIONS: '--require initialize.cjs', GH_TOKEN: 'fixture', USERPROFILE: home };
  assert.deepEqual(await windowsAcceptancePowerShellEnv(source, systemRoot, async actual => {
    assert.equal(actual, modules);
    return modules.toLowerCase();
  }), { USERPROFILE: home, SystemRoot: systemRoot, WINDIR: systemRoot, PSModulePath: modules.toLowerCase() });
  await assert.rejects(windowsAcceptancePowerShellEnv(source, systemRoot, async () => source.PSModulePath), /outside their expected path/);
  await assert.rejects(windowsAcceptancePowerShellEnv(source, systemRoot + ';' + source.PSModulePath,
    async () => assert.fail('must reject before resolving')), /canonical Windows SystemRoot/);
});

test('cleanup imports only named stock manifests before the original guarded script', () => {
  const modules = 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules';
  const original = "$ErrorActionPreference = 'Stop'\n$scheduler.Connect()";
  const args = ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(original, 'utf16le').toString('base64')];
  const updated = windowsAcceptanceModuleArgs(args, ['utility'], modules);
  assert.deepEqual(updated.slice(0, -1), args.slice(0, -1));
  const script = Buffer.from(updated.at(-1), 'base64').toString('utf16le');
  assert.match(script, /\$stockModules = \[IO.Path\]::Combine\(\$PSHOME, 'Modules'\)/);
  const pinned = script.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)?.[1];
  assert.equal(Buffer.from(pinned, 'base64').toString('utf8'), modules);
  assert.match(script, /\$env:PSModulePath = \$stockModules\n\$PSModuleAutoLoadingPreference = 'None'/);
  assert.match(script, /Import-Module -Name \(\[IO.Path\]::Combine\(\$stockModules, 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1'\)\) -ErrorAction Stop/);
  assert.match(script, /stock PowerShell utility loaded/);
  assert(script.endsWith(original));
  assert.doesNotMatch(script, /CimCmdlets|PowerShell.Management/);
  assert.throws(() => windowsAcceptanceModuleArgs(args, ['../Utility'], modules), /Unexpected Windows cleanup module/);
  assert.throws(() => windowsAcceptanceModuleArgs(args, ['utility', 'utility'], modules), /Unexpected Windows cleanup module/);
  assert.throws(() => windowsAcceptanceModuleArgs(['-Command', original], ['utility'], modules), /bounded Windows PowerShell/);
});

test('scoped PowerShell arguments round-trip structured input without reading stdin', () => {
  const input = { root: "D:\\É O'Brien & scratch\\windows-acceptance-fixture", target: "'; throw 'injected", launcher: '' };
  const args = windowsAcceptanceScopeArgs('Write-Output $scope.root', input);
  assert.deepEqual(args.slice(0, -1), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
  const script = Buffer.from(args.at(-1), 'base64').toString('utf16le');
  assert.match(script, /\$PSModuleAutoLoadingPreference = 'None'/);
  assert.doesNotMatch(script, /ReadToEnd|ConvertFrom-Json|injected/);
  const fields = [...script.matchAll(/(\w+) = \[Text.Encoding\]::UTF8.GetString\(\[Convert\]::FromBase64String\('([A-Za-z0-9+/=]*)'\)\)/g)];
  assert.deepEqual(Object.fromEntries(fields.map(([, name, data]) => [name, Buffer.from(data, 'base64').toString('utf8')])), input);
  assert.throws(() => windowsAcceptanceScopeArgs('', { root: 'valid', Root: 'duplicate' }), /input field/);
  assert.throws(() => windowsAcceptanceScopeArgs('', { 'root;fire': 'invalid' }), /input field/);
  assert.throws(() => windowsAcceptanceScopeArgs('', { root: 'a'.repeat(10_000) }), /exceeds its input limit/);
});

test('shortcut preflight checks configured paths and only classifies missing entries as absent', () => {
  assert.match(shortcutInspection, /\[Environment\+SpecialFolderOption\]::DoNotVerify/);
  assert.match(inspectShortcut, /catch \[IO.FileNotFoundException\], \[IO.DirectoryNotFoundException\] \{ return \$null \}/);
  assert.doesNotMatch(inspectShortcut, /Test-Path|\.Exists\(|catch \{/);
  assert.deepEqual(shortcutPhases.slice(-2), ['Programs attribute inspection', 'Programs shortcut inspection complete']);
});

test('inventory requires both local WMI queries and checks every scoped path field', () => {
  assert.match(inventoryInspection, /SELECT ProcessId, ExecutablePath, CommandLine FROM Win32_Process/);
  assert.match(inventoryInspection, /SELECT PathName FROM Win32_Service/);
  assert.match(inventoryInspection, /Scoped \$executable\) -or \(Scoped \$commandLine/);
  assert.match(inventoryInspection, /Scoped \(\$service.GetPropertyValue\('PathName'\)\)/);
  assert.doesNotMatch(inventoryInspection, /catch|SilentlyContinue|Import-Module/);
  assert.match(inventoryInspection, /Assert-ProcessInventory\nAssert-ServiceInventory\n$/);
});

const registrySlots = ['CurrentUser', 'LocalMachine'].flatMap(hive =>
  ['Registry64', 'Registry32'].flatMap(view =>
    [tester, stable].flatMap(app => ['install', 'uninstall'].map(kind => `slot|${hive}|${view}|${app}|${kind}`))));
const absentRegistry = () => registrySlots.map(slot => slot + '|absent');
const registryRow = (index, values) =>
  registrySlots[index] + '|present|' + values.map(value => value === null ? '-' : Buffer.from(value).toString('base64')).join('|');

test('registry inspection preserves both hives and views and exact UTF-8 values', () => {
  assert.doesNotMatch(registryInspection, /ConvertFrom-Json|ConvertTo-Json|New-Object/);
  assert.deepEqual(registryPhases, [
    'registry read CurrentUser Registry64', 'registry read CurrentUser Registry32',
    'registry read LocalMachine Registry64', 'registry read LocalMachine Registry32', 'registry output',
  ]);
  assert.deepEqual(parseWindowsRegistryInventory(absentRegistry().join('\r\n')), []);
  const rows = absentRegistry();
  const installed = "D:\\É O'Brien | テスター\\🚀";
  const display = '\uFEFFName with a pipe | and\r\na newline';
  rows[0] = registryRow(0, [installed, display, null]);
  rows[4] = registryRow(4, [installed, display, '']);
  rows[15] = registryRow(15, [display, version, 'uninstall value', 'quiet value']);
  const current = { kind: 'install', app: tester, user: true, location: installed, shortcut: display };
  assert.deepEqual(parseWindowsRegistryInventory(rows.join('\r\n')), [
    { ...current, menu: null },
    { ...current, menu: '' },
    { kind: 'uninstall', app: stable, user: false, name: display, version, command: 'uninstall value', quiet: 'quiet value' },
  ]);
  const owned = absentRegistry();
  const command = `"${paths.uninstaller}" /currentuser`;
  owned[0] = registryRow(0, [paths.app, windowsTesterProduct, null]);
  owned[1] = registryRow(1, [windowsTesterProduct, version, command, command + ' /S']);
  assertTesterRegistration(parseWindowsRegistryInventory(owned.join('\n')), paths, version);
  owned[8] = registryRow(8, [paths.app, windowsTesterProduct, null]);
  assert.throws(() => assertTesterRegistration(parseWindowsRegistryInventory(owned.join('\n')), paths, version),
    /only the per-user Tester registrations/);
});

test('registry inspection refuses missing, duplicate, foreign or malformed slot output', () => {
  assert.throws(() => parseWindowsRegistryInventory(absentRegistry().slice(0, -1).join('\n')), /Invalid Windows installer inventory/);
  for (const replacement of [
    registrySlots[1] + '|absent',
    registrySlots[0].replace(tester, 'foreign') + '|absent',
    registrySlots[0] + '|absent|extra',
    registrySlots[0] + '|present|only-one',
    registrySlots[0] + '|present|eA|eA==|-',
    registrySlots[0] + '|present|/w==|eA==|-',
    registryRow(0, [null, windowsTesterProduct, null]),
    registryRow(0, ['a'.repeat(4097), windowsTesterProduct, null]),
  ]) {
    const rows = absentRegistry();
    rows[0] = replacement;
    assert.throws(() => parseWindowsRegistryInventory(rows.join('\n')), /Invalid Windows installer inventory/);
  }
});

test('scratch setup uses literal data, direct ACL construction and fixed checkpoints', () => {
  const scratch = "D:\\É O'Brien & scratch\\windows-acceptance-fixture";
  const sid = 'S-1-5-21-123-456-789-1001';
  const script = Buffer.from(windowsAcceptanceScratchArgs(scratch, sid).at(-1), 'base64').toString('utf16le');
  assert.doesNotMatch(script, /New-Object|ConvertFrom-Json|Get-Item|ReadToEnd|O'Brien/);
  const payload = script.match(/FromBase64String\('([A-Za-z0-9+/=]+)'\)/)?.[1];
  assert.equal(Buffer.from(payload, 'base64').toString('utf8'), scratch);
  assert.match(script, /GetCurrent\(\).User\nif \(\$sid.Value -cne 'S-1-5-21-123-456-789-1001'/);
  assert.match(script, /GetAttributes\(\$root\)[\s\S]*ReparsePoint[\s\S]*DirectorySecurity\]::new\(\)/);
  assert.match(script, /SetAccessRuleProtection\(\$true, \$false\)[\s\S]*FileSystemAccessRule\]::new[\s\S]*SetAccessControl\(\$acl\)[\s\S]*GetAccessControl\(\)/);
  assert.deepEqual([...script.matchAll(/\[Console\]::WriteLine\('([^']+)'\)/g)].map(match => match[1]), [
    'scratch path decoding', 'scratch directory inspection', 'scratch ACL construction',
    'scratch ACL write', 'scratch ACL readback', 'scratch ACL verified',
  ]);
  assert.throws(() => windowsAcceptanceScratchArgs(scratch, 'S-1-5-18'), /per-user Windows login SID/);
});

test('a signed-out baseline yields evidence only after verified removal without an updater', async () => {
  for (const leaveRegistration of [false, true]) {
    const f = fixture();
    if (leaveRegistration) f.ops.uninstall = async () => {};
    const result = runWindowsAcceptanceScope(paths, f.ops, async scope => {
      await scope.install(input, version);
      f.events.push('smoke');
      return { signedOut: true };
    });
    if (leaveRegistration) await assert.rejects(result, /registration remains/);
    else {
      assert.deepEqual(await result, { signedOut: true });
      assert.deepEqual(f.events, ['install', 'smoke', 'uninstall', 'scratch']);
      assert.equal(f.dirs.size, 0);
    }
  }
});

test('waits for one verified NSIS worker before checking for residue or releasing evidence', async t => {
  for (const [scenario, failure] of [
    ['delayed completion'], ['permanent residue', /registration remains/], ['nonzero exit', /uninstall failed/],
    ['timeout', /timed out/], ['changed copy', /uninstaller copy changed/], ['changed ownership', /unsafe acceptance root/],
    ['task reappeared', /existing updater task/],
  ]) await t.test(scenario, async t => {
    const root = await mkdtemp(join(tmpdir(), 'Tester scratch '));
    t.after(() => rm(root, { recursive: true, force: true }));
    const app = join(root, 'app');
    const layout = { ...paths, root, app, uninstaller: join(app, 'Uninstall Tester.exe') };
    await mkdir(app);
    await writeFile(layout.uninstaller, 'observed');
    const f = fixture(layout);
    f.state.digest = createHash('sha256').update('observed').digest('hex');
    const env = { TEMP: root };
    const phases = [];
    const launch = t.mock.fn((exe, args, options) => {
      assert.equal(exe, join(root, 'tester-uninstall.exe'));
      assert.deepEqual(args, ['/currentuser', '/S', `_?=${app}`]);
      assert.deepEqual(options, { argv0: `"${exe}"`, windowsVerbatimArguments: true, windowsHide: true,
        cwd: root, env, stdio: 'ignore', timeout: 120_000 });
      const child = new EventEmitter();
      f.events.push('started');
      setImmediate(() => {
        f.events.push('finished');
        f.dirs.delete(app);
        if (scenario !== 'permanent residue') f.state.rows = [];
        if (scenario === 'changed ownership') f.state.linked = true;
        if (scenario === 'task reappeared') f.state.task = 'foreign';
        child.killed = scenario === 'timeout';
        child.emit('close', scenario === 'nonzero exit' ? 1 : 0, null);
      });
      return child;
    });
    f.ops.uninstall = installed => uninstallWindowsTester(layout, installed, {
      env, launch, report: phase => phases.push(phase),
      async assertPrivateControlPath(file, directory, parent) {
        assert.deepEqual([file, directory, parent], [join(root, 'tester-uninstall.exe'), false, true]);
        if (scenario === 'changed copy') await writeFile(file, 'replaced');
        return lstat(file);
      },
    });
    const result = runWindowsAcceptanceScope(layout, f.ops, async scope => {
      await scope.install(input, version);
      f.state.rows.push(...registry(version, layout)); // both registry views
      return 'verified';
    });
    if (failure) await assert.rejects(result, failure);
    else assert.equal(await result, 'verified');
    assert.equal(launch.mock.callCount(), scenario === 'changed copy' ? 0 : 1);
    assert.equal(phases.includes('Tester uninstaller exited successfully'),
      !['nonzero exit', 'timeout', 'changed copy'].includes(scenario));
    if (failure) assert(!f.events.includes('scratch'));
    else assert.deepEqual(f.events, ['install', 'started', 'finished', 'scratch']);
  });
});

test('tears down an owned in-place upgrade after success or scenario failure', async t => {
  for (const failure of [false, true]) await t.test(failure ? 'scenario failure' : 'successful upgrade', async () => {
    const f = fixture();
    const scenario = runWindowsAcceptanceScope(paths, f.ops, async scope => {
      assert.equal(await scope.install({ ...input, installer: { ...input.installer, name: 'baseline.exe' } }, '0.7.0'), paths.executable);
      await f.pair(scope);
      assert.equal(await scope.install(input, version), paths.executable);
      if (failure) throw Error('observation failed');
      return 'observed';
    });
    if (failure) await assert.rejects(scenario, /observation failed/);
    else assert.equal(await scenario, 'observed');
    assert.deepEqual(f.events, ['install', 'install', 'detach', 'uninstall', 'daemon', 'scratch']);
    assert.equal(f.dirs.size, 0);
  });
});

test('refuses a dirty login before calling the scenario', async t => {
  for (const [name, change] of [
    ['installer', f => { f.state.rows = registry(version); }],
    ['task', f => { f.state.task = 'foreign'; }],
    ['profile', f => { f.dirs.add(paths.profile); }],
    ['standalone data', f => { f.dirs.add(paths.daemon); }],
    ['process', f => { f.state.process = true; }],
  ]) await t.test(name, async () => {
    const f = fixture();
    change(f);
    await assert.rejects(runWindowsAcceptanceScope(paths, f.ops, () => assert.fail('must refuse preflight')),
      /disposable|existing updater|process/);
    assert.deepEqual(f.events, []);
  });
});

test('leaves active, replaced or unverified state untouched', async t => {
  for (const [name, change, failure] of [
    ['foreign definition', f => { f.state.task = 'foreign'; }, /foreign updater/],
    ['active task', f => { f.state.running = true; }, /still active/],
    ['orphan process', f => { f.state.process = true; }, /process is still/],
    ['replaced uninstaller', f => { f.state.digest = 'changed'; }, /uninstaller changed/],
    ['redirected data root', f => { f.state.linked = true; }, /unsafe acceptance root/],
    ['replaced shortcut', f => { f.state.foreignShortcut = true; }, /foreign Tester shortcut/],
  ]) await t.test(name, async () => {
    const f = fixture();
    await assert.rejects(runWindowsAcceptanceScope(paths, f.ops, async scope => {
      await scope.install(input, version);
      await f.pair(scope);
      change(f);
    }), failure);
    assert.deepEqual(f.events, ['install']);
  });
});

test('a partial install or unverified detach can never pass cleanup', async () => {
  const f = fixture();
  await assert.rejects(runWindowsAcceptanceScope(paths, f.ops, async () => {
    f.dirs.add(paths.app);
    throw Error('install was interrupted');
  }), /unobserved Windows installation/);
  assert.deepEqual(f.events, []);
  const g = fixture();
  const original = g.ops.ownedUpdater;
  g.ops.ownedUpdater = async (...args) => ({ ...await original(...args), detach: async () => {} });
  await assert.rejects(runWindowsAcceptanceScope(paths, g.ops, async scope => {
    await scope.install(input, version);
    await g.pair(scope);
  }), /existing updater task/);
  assert.deepEqual(g.events, ['install']);
});

const hostedWindows = process.platform === 'win32' && process.arch === 'x64' &&
  process.env.GITHUB_ACTIONS === 'true' && process.env.RUNNER_ENVIRONMENT === 'github-hosted';

function windowsScenario(failure, scenario = 'fresh') {
  const f = fixture();
  const seal = 'f'.repeat(64);
  const identity = { account: 'account', user: 'user', ticket: 'fixture', expiresAt: Math.floor(Date.now() / 1000) + 600 };
  const observed = { account: identity.account, computer: 'computer', device: 'device', pairedAt: 'paired' };
  const source = { version, daemon: '0.20.1' };
  const baseline = scenario === 'fresh' ? undefined : {
    version: '0.7.1', daemon: '0.19.1', path: temp + '\\reviewed-baseline.exe',
    installer: { path: 'reviewed-baseline.exe', size: 11, sha512: 'B'.repeat(86) + '==' },
    daemonSetupSha256: 'a'.repeat(64),
    async verifyInstalled(resources) {
      assert.equal(resources, paths.app + '\\resources');
      f.events.push('baseline seal');
      return this.daemonSetupSha256;
    },
  };
  const initial = baseline ?? { ...source, daemonSetupSha256: seal };
  const code = '1234567890ABCDEF12345678';
  const paired = { auth: 'signed-in', connected: true, workReady: true, account: { id: identity.account },
    localComputerId: observed.computer, device: { id: observed.device }, presence: {
      computer: { id: observed.computer, pairedAt: observed.pairedAt }, daemonConnected: true,
      runtime: { managedUpdates: 1, appVersion: initial.daemon },
    } };
  let view = { auth: 'signed-out' };
  const candidate = {
    path: temp + '\\tester.exe', installer: { path: 'tester.exe', sha512: 'A'.repeat(86) + '==' }, daemonSetupSha256: seal,
    async verifyInstalled(resources) {
      assert.equal(resources, paths.app + '\\resources');
      f.events.push('seal');
      return failure === 'seal' ? 'e'.repeat(64) : seal;
    },
  };
  const app = {
    async closeWindow() {
      f.events.push('close app');
      if (failure === 'close') throw Error('close');
      f.state.process = failure === 'lingering';
    },
    async evaluate(_fn, method, args) {
      if (args === 'Sign in') view = { auth: 'waiting', approvalCode: code };
      if (args === 'Use this computer') {
        view = paired;
        f.events.push('pair');
        f.dirs.add(paths.daemon);
        f.state.task = 'previous';
        f.state.running = true;
      }
      if (method === 'connection') return view;
      if (method === 'computerSetupInfo') return { computerId: observed.computer, verifiedLocal: true, activeWork: failure === 'busy' };
      if (method === 'disconnectComputer') {
        assert.deepEqual(args, { expectedComputerId: observed.computer, expectedPairedAt: observed.pairedAt });
        f.events.push('disconnect');
        if (failure === 'account') throw Error('account');
        view = { ...paired, presence: { computer: null } };
        if (failure === 'changed session') view.device = { id: 'different' };
        return { status: 'disconnected' };
      }
      if (method === 'signOut') {
        f.events.push('sign out');
        return { auth: failure === 'sign-out' ? 'signed-in' : 'signed-out' };
      }
      return true;
    },
  };
  let browserSession = 0;
  const browser = session => ({ async navigate() {}, async evaluate(fn, ...args) {
    assert.equal(browserSession, session, 'Approval must use the open Chrome profile');
    if (fn === redeem) assert.equal(args[0], identity.ticket);
    if (fn === approve) view = { ...paired, presence: { computer: null } };
    if (fn === emptyAccount) {
      assert.equal(args[0], identity.user);
      assert.equal(args[2], identity.account);
    }
    if (String(fn).includes('Clerk.signOut')) f.events.push('browser sign-out');
    return true;
  } });
  const install = f.ops.install;
  f.ops.install = async input => {
    assert.equal(browserSession, 0, 'Chrome still uses installer scratch');
    const installingBaseline = input.installer.name === baseline?.installer.path;
    const installer = installingBaseline ? baseline.installer : candidate.installer;
    assert.deepEqual(input, { directory: temp, installer: { name: installer.path, size: installer.size ?? 10, sha512: installer.sha512 } });
    if (scenario === 'upgrade' && !installingBaseline) {
      f.events.push('replace');
      if (failure === 'task stopped') f.state.running = false;
      if (failure === 'task replaced') f.state.task = 'foreign';
    }
    return install(input);
  };
  const own = f.ops.ownedUpdater;
  f.ops.ownedUpdater = async release => {
    f.events.push('updater ownership');
    assert.deepEqual(release, { daemon: initial.daemon, seal: initial.daemonSetupSha256 });
    if (failure === 'ownership') throw Error('ownership');
    if (failure === 'lost pairing') view = { ...paired, presence: { computer: null } };
    if (failure === 'foreign device') view = { ...paired, device: { id: 'different' } };
    if (failure === 'foreign account') view = { ...paired, account: { id: 'different' } };
    return { ...await own(release), async stop() {
      assert.equal(f.state.task, 'previous');
      assert.equal(f.state.running, true);
      f.events.push('stop daemon');
      if (failure === 'shutdown') throw Error('shutdown');
      f.state.running = false;
    } };
  };
  const reopened = { ...app };
  const ops = {
    withinScope: (run, { mayTeardown }) => runWindowsAcceptanceScope(paths, f.ops, run, mayTeardown),
    stat: async input => {
      if (input === baseline?.path) return { isFile: () => true, size: 11 };
      assert.equal(input, candidate.path);
      return { isFile: () => true, size: 10 };
    },
    async openSession(input) {
      assert.deepEqual(input, { binary: paths.executable, root: paths.root, profile: paths.profile });
      f.events.push('launch');
      f.state.process = true;
      browserSession = 1;
      return { app, browser: browser(1),
        async reopenDesktop() {
          assert(!f.state.process && browserSession === 0);
          f.events.push('reopen app');
          view = { ...view, presence: { ...view.presence, runtime: { managedUpdates: 1, appVersion: source.daemon } } };
          f.state.process = true;
          return reopened;
        },
        async reopenBrowser() {
          assert.equal(browserSession, 0);
          f.events.push('reopen browser');
          if (failure === 'browser recovery') throw Error('browser recovery');
          browserSession = 2;
          return browser(2);
        },
        async closeBrowser() {
          f.events.push('close browser');
          if (failure === 'browser') throw Error('browser');
          browserSession = 0;
        },
      };
    },
    async observe(desktop, input) {
      const prior = desktop === app;
      assert.equal(desktop, prior ? app : reopened);
      assert.deepEqual(input, { account: identity.account, daemon: prior ? initial.daemon : source.daemon,
        profile: paths.profile, daemonData: paths.daemon, ...(scenario === 'upgrade' ? { requireIdle: true } : {}),
        ...(prior ? {} : { previous: observed }) });
      assert.equal(view.presence.runtime.appVersion, input.daemon);
      f.events.push('idle workbench');
      if (prior || failure !== 'changed pairing') return observed;
      view.presence.computer = { ...view.presence.computer, pairedAt: 'new pairing' };
      return { ...observed, pairedAt: 'new pairing' };
    },
    makeRetention() {
      assert.equal(scenario, 'upgrade');
      return {
        async prepare(desktop, scope) {
          assert.equal(desktop, app);
          assert.deepEqual(scope, { ...observed, daemon: baseline.daemon });
          f.events.push('prepare retention');
        },
        async verify(desktop, scope) {
          assert.equal(desktop, reopened);
          assert.deepEqual(scope, { ...observed, daemon: source.daemon });
          f.events.push('verify retention');
          if (failure === 'missing retained data') throw Error('missing retained data');
        },
        async cleanup(desktop, scope) {
          assert.equal(desktop, reopened);
          assert.deepEqual(scope, { ...observed, daemon: source.daemon });
          f.events.push('restore retention');
        },
      };
    },
  };
  return { ...f, input: { source, candidate: scenario === 'readiness' ? undefined : candidate, baseline, identity }, ops };
}

test('fresh Windows observation binds the installed seal and paired updater through scoped teardown', async () => {
  const f = windowsScenario();
  assert.equal(await runWindowsFreshScenario(f.input, f.ops), undefined);
  assert.deepEqual(f.events, ['install', 'seal', 'launch', 'pair', 'idle workbench', 'updater ownership',
    'disconnect', 'sign out', 'browser sign-out', 'close app', 'close browser', 'stop daemon', 'detach', 'uninstall', 'daemon', 'scratch']);
});

test('fresh Windows observation fails closed when a release step or cleanup is unverified', async t => {
  const failures = { seal: /seal/, ownership: /ownership/, account: /account/, busy: /idle local computer/,
    'lost pairing': /observed signed-in computer/, 'foreign device': /different Desktop profile/,
    'foreign account': /unverified account/, 'changed session': /session changed before sign-out/, 'sign-out': /signed-out/,
    close: /close/, browser: /browser/, lingering: /app is still using the scope/, shutdown: /shutdown/ };
  for (const [failure, error] of Object.entries(failures)) {
    await t.test(failure, async () => {
      const f = windowsScenario(failure);
      await assert.rejects(runWindowsFreshScenario(f.input, f.ops), error);
      if (failure === 'seal') {
        assert.deepEqual(f.events, ['install', 'seal', 'uninstall', 'scratch']);
      } else {
        assert(f.events.includes('close browser'));
        if (['busy', 'lost pairing', 'foreign device', 'foreign account'].includes(failure)) assert(!f.events.includes('disconnect'));
        if (['foreign device', 'foreign account', 'changed session'].includes(failure)) assert(!f.events.includes('sign out'));
        assert.equal(f.events.includes('stop daemon'), failure === 'shutdown');
        assert(!f.events.some(event => ['detach', 'uninstall', 'daemon', 'scratch'].includes(event)));
        assert(f.dirs.has(paths.daemon));
      }
    });
  }
  const f = windowsScenario();
  await assert.rejects(runWindowsFreshScenario({ ...f.input, candidate: {
    ...f.input.candidate, path: temp + '\\replacement.exe',
  } }, f.ops), /exact staged Windows installer/);
  assert.deepEqual(f.events, []);
});

test('Windows readiness verifies the baseline seal and tears down its paired updater', async () => {
  const f = windowsScenario(undefined, 'readiness');
  assert.equal(await runWindowsReadinessScenario(f.input, f.ops), undefined);
  assert.deepEqual(f.events, ['install', 'baseline seal', 'launch', 'pair', 'idle workbench', 'updater ownership',
    'disconnect', 'sign out', 'browser sign-out', 'close app', 'close browser', 'stop daemon', 'detach', 'uninstall', 'daemon', 'scratch']);

  const bad = windowsScenario(undefined, 'readiness');
  bad.input.baseline.installer.size++;
  await assert.rejects(runWindowsReadinessScenario(bad.input, bad.ops), /baseline size differs/);
  assert.deepEqual(bad.events, []);
});

test('Windows upgrade reopens the same installation and stops the retained baseline updater', async () => {
  const bad = windowsScenario(undefined, 'upgrade');
  bad.input.baseline.installer.size++;
  await assert.rejects(runWindowsUpgradeScenario(bad.input, bad.ops), /baseline size differs/);
  assert.deepEqual(bad.events, []);

  const f = windowsScenario(undefined, 'upgrade');
  assert.equal(await runWindowsUpgradeScenario(f.input, f.ops), undefined);
  assert.deepEqual(f.events, ['install', 'baseline seal', 'launch', 'pair', 'idle workbench', 'updater ownership',
    'prepare retention', 'close app', 'close browser', 'replace', 'install', 'seal', 'reopen app', 'idle workbench',
    'verify retention', 'restore retention', 'reopen browser', 'disconnect', 'sign out', 'browser sign-out', 'close app',
    'close browser', 'stop daemon', 'detach', 'uninstall', 'daemon', 'scratch']);
});

test('Windows readiness and upgrade reject each other’s inputs before installation', async () => {
  const readiness = windowsScenario(undefined, 'readiness');
  const upgrade = windowsScenario(undefined, 'upgrade');
  await assert.rejects(runWindowsUpgradeScenario(readiness.input, readiness.ops), /requires the reviewed baseline and staged candidate/);
  await assert.rejects(runWindowsReadinessScenario(upgrade.input, upgrade.ops), /requires only the reviewed baseline/);
  assert.deepEqual([...readiness.events, ...upgrade.events], []);
});

test('Windows upgrade withholds native teardown when replacement or retention cannot be proved', async t => {
  for (const [failure, expected] of [
    ['browser', /browser/], ['seal', /seal differs/], ['task stopped', /updater changed or stopped/], ['task replaced', /foreign updater task/],
    ['changed pairing', /changed the observed pairing/], ['missing retained data', /missing retained data/],
    ['browser recovery', /browser recovery/],
  ]) await t.test(failure, async () => {
    const f = windowsScenario(failure, 'upgrade');
    await assert.rejects(runWindowsUpgradeScenario(f.input, f.ops), expected);
    if (failure === 'browser') assert(!f.events.includes('replace'));
    else if (failure === 'browser recovery') assert(f.events.includes('disconnect') && f.events.includes('sign out'));
    else assert(f.events.includes('browser sign-out'));
    if (failure === 'changed pairing') assert(!f.events.includes('disconnect'));
    if (!['missing retained data', 'browser recovery'].includes(failure)) assert(!f.events.includes('restore retention'));
    assert(!f.events.some(event => ['stop daemon', 'detach', 'uninstall', 'daemon', 'scratch'].includes(event)));
    assert(f.dirs.has(paths.daemon));
  });
});

test('a Windows upgrade seal failure survives the account cleanup diagnostics', async () => {
  const f = windowsScenario('seal', 'upgrade');
  const stages = [];
  const diagnostics = [];
  await assert.rejects(runWindowsUpgradeScenario({
    ...f.input,
    stage: value => stages.push(value),
    report: (name, status) => diagnostics.push([name, status]),
  }, f.ops), /Installed daemon seal differs from the verified installer/);
  assert.equal(stages.at(-1), 'verify the installed replacement Windows Tester seal');
  assert(stages.includes('disconnect the observed idle Windows computer and sign out'));
  assert.deepEqual(diagnostics.filter(([name]) => name !== 'ticket-seconds-remaining'),
    [['windows-account-cleanup', 'unverified']]);
  assert(f.events.includes('pair') && f.events.includes('browser sign-out'));
  assert(!f.events.some(event => ['reopen app', 'disconnect', 'sign out', 'stop daemon', 'detach', 'uninstall'].includes(event)));
});

test('Windows scope refuses shutdown before an updater has been recorded', async () => {
  const f = fixture();
  await assert.rejects(runWindowsAcceptanceScope(paths, f.ops, scope => scope.stopUpdater()), /recorded Windows updater/);
  assert.deepEqual(f.events, ['scratch']);
});

async function hostedPowerShell() {
  const systemRoot = await realpath(process.env.SystemRoot);
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = await windowsAcceptancePowerShellEnv(process.env, systemRoot);
  const run = (args, timeout = 15_000) => spawnSync(powershell, args, {
    env, encoding: 'utf8', windowsHide: true, timeout, maxBuffer: 16_384, stdio: ['ignore', 'pipe', 'pipe'],
  });
  return { systemRoot, env, run };
}

test('hosted Windows shortcut inspection distinguishes absence, reparse points and exact link targets', {
  skip: !hostedWindows, timeout: 120_000,
}, async () => {
  const { systemRoot, run } = await hostedPowerShell();
  const home = await mkdtemp(join(await realpath(process.env.RUNNER_TEMP), 'windows-shortcuts-'));
  const folder = join(home, 'shortcuts');
  const name = 'fixture.lnk';
  const target = join(systemRoot, 'System32', 'cmd.exe');
  const inspect = (parent, target = '') => run(windowsAcceptanceScopeArgs(
    `${inspectShortcut}\nAssert-TesterShortcut $scope.parent 'Desktop'`, { home, parent, name, target }));
  const check = (result, status, message) => {
    assert.equal(result.error?.code, undefined);
    assert.equal(result.status, status);
    assert(message.test(status === 0 ? result.stdout : result.stderr), `Expected shortcut fixture outcome ${message}`);
  };
  try {
    check(inspect(folder), 0, /Desktop configured directory absent/);
    check(inspect(home + '-outside'), 1, /Invalid configured per-user shortcut location/);
    check(inspect(join(home, 'NUL', 'shortcuts')), 1, /Invalid configured shortcut path component/);
    await mkdir(folder);
    check(inspect(folder), 0, /Desktop link absent/);
    const junction = join(home, 'junction');
    await symlink(folder, junction, 'junction');
    check(inspect(junction), 1, /Invalid configured shortcut directory/);
    const entry = join(folder, name);
    await mkdir(entry);
    check(inspect(folder, target), 1, /Unexpected Tester shortcut/);
    await rm(entry, { recursive: true });
    const create = run(windowsAcceptanceScopeArgs(String.raw`
$shell = [Activator]::CreateInstance([type]::GetTypeFromProgID('WScript.Shell', $true))
$link = $shell.CreateShortcut($scope.entry)
$link.TargetPath = $scope.target
$link.Save()
[Console]::WriteLine('fixture shortcut saved')
`, { entry, target }));
    check(create, 0, /fixture shortcut saved/);
    check(inspect(folder), 1, /Unexpected Tester shortcut/);
    check(inspect(folder, entry), 1, /Unexpected Tester shortcut target/);
    check(inspect(folder, target), 0, /Desktop link validation/);
  } finally {
    await rm(home, { recursive: true });
  }
});

test('hosted Windows checks both native inventories independently of teardown', { skip: !hostedWindows, timeout: 120_000 }, async t => {
  const { run } = await hostedPowerShell();
  const root = await mkdtemp(join(await realpath(process.env.RUNNER_TEMP), 'windows-inventory-'));
  const invoke = (script, extra = {}) => run(windowsAcceptanceScopeArgs(`${inventoryFunctions}\n${script}`,
    { root, daemon: '', launcher: '', ...extra }), 25_000);
  const requireOutcome = (test, result, expectedStatus, expectedPhase) => {
    for (const line of result.stdout.split(/\r?\n/)) {
      if (inventoryPhases.includes(line) || line === expectedPhase) test.diagnostic(line);
    }
    assert.equal(result.error?.code, undefined);
    assert.equal(result.status, expectedStatus);
    assert(result.stdout.trim().endsWith(expectedPhase), `Expected ${expectedPhase}`);
  };
  try {
    await t.test('process query completes and detects a known process command line', test => {
      requireOutcome(test, invoke('Assert-ProcessInventory'), 0, 'Windows process inventory verified');
      const result = invoke(String.raw`
$witness = [System.Management.ManagementObject]::new($namespace,
  [System.Management.ManagementPath]::new('Win32_Process.Handle="' + $scope.pid + '"'), $null)
$witness.Get()
$scope.launcher = $witness.GetPropertyValue('CommandLine')
if (-not $scope.launcher) { throw 'Missing process fixture command line' }
Assert-ProcessInventory
`, { pid: String(process.pid) });
      requireOutcome(test, result, 1, 'process uses acceptance scope');
    });
    await t.test('service query completes and detects a known service registration path', test => {
      requireOutcome(test, invoke('Assert-ServiceInventory'), 0, 'Windows service inventory verified');
      const result = invoke(String.raw`
$witness = [System.Management.ManagementObject]::new($namespace,
  [System.Management.ManagementPath]::new('Win32_Service.Name="Winmgmt"'), $null)
$witness.Get()
$scope.launcher = $witness.GetPropertyValue('PathName')
if (-not $scope.launcher) { throw 'Missing service fixture registration path' }
Assert-ServiceInventory
`);
      requireOutcome(test, result, 1, 'service uses acceptance scope');
    });
  } finally {
    await rm(root, { recursive: true });
  }
});

test('hosted Windows verifies ownership and removes an isolated fixture profile', {
  skip: !hostedWindows, timeout: 120_000,
}, async () => {
  const { run } = await hostedPowerShell();
  const root = await mkdtemp(join(await realpath(process.env.RUNNER_TEMP), 'windows-profile-'));
  const profile = join(root, 'profile');
  try {
    const identity = await lstat(root);
    const sid = run(windowsAcceptanceScopeArgs('[Console]::WriteLine([System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value)', {}));
    assert.equal(sid.status, 0);
    const secure = run(windowsAcceptanceScratchArgs(root, sid.stdout.trim().split(/\r?\n/).at(-1)));
    assert.equal(secure.status, 0);
    assert(secure.stdout.trim().endsWith('scratch ACL verified'));
    await mkdir(profile);
    await writeFile(join(profile, 'fixture.txt'), 'disposable profile');
    await assertWindowsAcceptanceTree(root, identity);
    await rm(root, { recursive: true });
    await assert.rejects(lstat(profile), { code: 'ENOENT' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('hosted Windows removes smoke output and its nested Electron profile before returning', {
  skip: !hostedWindows, timeout: 120_000,
}, async t => {
  let smoke, profile;
  const value = await withWindowsAcceptanceCleanup(async scope => {
    smoke = scope.profile;
    await mkdir(smoke);
    profile = await mkdtemp(join(smoke, 'profile-'));
    await writeFile(join(smoke, 'result.json'), '{}');
    await writeFile(join(profile, 'fixture.txt'), 'disposable profile');
    return 'fixture';
  }, { report: stage => t.diagnostic(stage) });
  assert.equal(value, 'fixture');
  await assert.rejects(lstat(profile), { code: 'ENOENT' });
  await assert.rejects(lstat(smoke), { code: 'ENOENT' });
});
