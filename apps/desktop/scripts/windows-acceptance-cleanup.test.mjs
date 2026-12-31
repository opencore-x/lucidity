import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { lstat, mkdir, mkdtemp, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import test from 'node:test';
import { windowsTesterProduct } from './installer-config.mjs';
import { assertTesterRegistration, runWindowsAcceptanceScope, windowsAcceptancePaths, windowsAcceptancePowerShellEnv,
  windowsAcceptanceModuleArgs, windowsAcceptanceScopeArgs, windowsAcceptanceScratchArgs, withWindowsAcceptanceCleanup }
  from '../../../scripts/desktop-release/windows-acceptance-cleanup.mjs';
import { parseWindowsRegistryInventory, registryInspection, registryPhases }
  from '../../../scripts/desktop-release/windows-acceptance-registry.mjs';
import { inspectShortcut, shortcutInspection, shortcutPhases } from '../../../scripts/desktop-release/windows-acceptance-shortcuts.mjs';

const temp = 'D:\\Runner scratch';
const home = 'C:\\Users\\Runner';
const root = temp + '\\windows-acceptance-fixture';
const paths = windowsAcceptancePaths(temp, home, root);
const tester = '672c4d75-c14f-5fad-841b-2676ea5f1800';
const stable = '38c2a03a-a9fd-5d42-a6ca-6265d5659d4d';
const version = '0.8.0';
const input = { directory: temp, installer: { name: 'tester.exe', size: 1, sha512: 'fixture' } };
const registry = version => {
  const command = `"${paths.uninstaller}" /currentuser`;
  return [
    { kind: 'install', app: tester, user: true, location: paths.app, shortcut: windowsTesterProduct },
    { kind: 'uninstall', app: tester, user: true, name: windowsTesterProduct, version, command, quiet: command + ' /S' },
  ];
};

function fixture() {
  const events = [];
  const dirs = new Set([paths.root]);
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
      dirs.add(paths.app);
      dirs.add(paths.profile);
      state.rows = registry(installer.name === 'baseline.exe' ? '0.7.0' : version);
      return paths.executable;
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
    async uninstall() { events.push('uninstall'); dirs.delete(paths.app); state.rows = []; },
    async remove(root) {
      events.push(root === paths.daemon ? 'daemon' : 'scratch');
      if (root === paths.root) dirs.delete(paths.profile);
      dirs.delete(root);
    },
  };
  const pair = async scope => {
    dirs.add(paths.daemon);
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

test('hosted Windows shortcut inspection distinguishes absence, reparse points and exact link targets', {
  skip: !hostedWindows, timeout: 120_000,
}, async () => {
  const systemRoot = await realpath(process.env.SystemRoot);
  const powershell = join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const env = await windowsAcceptancePowerShellEnv(process.env, systemRoot);
  const home = await mkdtemp(join(await realpath(process.env.RUNNER_TEMP), 'windows-shortcuts-'));
  const folder = join(home, 'shortcuts');
  const name = 'fixture.lnk';
  const target = join(systemRoot, 'System32', 'cmd.exe');
  const run = (script, scope) => spawnSync(powershell, windowsAcceptanceScopeArgs(script, scope), {
    env, encoding: 'utf8', windowsHide: true, timeout: 15_000, maxBuffer: 16_384, stdio: ['ignore', 'pipe', 'pipe'],
  });
  const inspect = (parent, target = '') => run(`${inspectShortcut}\nAssert-TesterShortcut $scope.parent 'Desktop'`,
    { home, parent, name, target });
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
    const create = run(String.raw`
$shell = [Activator]::CreateInstance([type]::GetTypeFromProgID('WScript.Shell', $true))
$link = $shell.CreateShortcut($scope.entry)
$link.TargetPath = $scope.target
$link.Save()
[Console]::WriteLine('fixture shortcut saved')
`, { entry, target });
    check(create, 0, /fixture shortcut saved/);
    check(inspect(folder), 1, /Unexpected Tester shortcut/);
    check(inspect(folder, entry), 1, /Unexpected Tester shortcut target/);
    check(inspect(folder, target), 0, /Desktop link validation/);
  } finally {
    await rm(home, { recursive: true });
  }
});

test('hosted Windows inspects the real clean login and removes a private fixture profile', {
  skip: !hostedWindows, timeout: 120_000,
}, async t => {
  let profile;
  const value = await withWindowsAcceptanceCleanup(async scope => {
    profile = scope.profile;
    await mkdir(profile);
    await writeFile(join(profile, 'fixture.txt'), 'disposable profile');
    return 'fixture';
  }, { report: stage => t.diagnostic(stage) });
  assert.equal(value, 'fixture');
  await assert.rejects(lstat(profile), { code: 'ENOENT' });
});
