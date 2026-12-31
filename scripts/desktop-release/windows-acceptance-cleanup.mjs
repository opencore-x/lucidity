import assert from 'node:assert/strict';
import { execFile, execFileSync } from 'node:child_process';
import { lstat, mkdtemp, readdir, realpath, rm, rmdir } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { win32 as path } from 'node:path';
import { windowsTesterProduct } from '../../apps/desktop/scripts/installer-config.mjs';
import { installWindows } from './install-windows.mjs';
import { fileDigest } from './runtime-artifacts.mjs';

// electron-builder 26.18.0 derives these NSIS keys from the two app IDs.
const tester = '672c4d75-c14f-5fad-841b-2676ea5f1800';
const stable = '38c2a03a-a9fd-5d42-a6ca-6265d5659d4d';
const ids = [tester, stable];
const versionPattern = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;
const localSid = /^S-1-5-21-(?:\d+-){3}\d+$/;
const same = (left, right) => typeof left === 'string' && left.toLowerCase() === right.toLowerCase();

function inside(parent, child) {
  const relative = path.relative(parent, child);
  return Boolean(relative && relative !== '..' && !relative.startsWith('..\\') && !path.isAbsolute(relative));
}

export function windowsAcceptancePaths(temp, home, root) {
  for (const item of [temp, home, root]) {
    assert(/^[a-z]:\\[^:<>|?*"\0\r\n]+$/i.test(item) && path.resolve(item) === item,
      'Require canonical local Windows paths');
  }
  assert(same(path.dirname(root), temp) && /^windows-acceptance-[a-z0-9]+$/i.test(path.basename(root)),
    'Require a dedicated acceptance directory directly beneath runner scratch');
  const app = path.join(root, 'app');
  const daemon = path.join(home, '.lucidity');
  assert(!inside(daemon, root) && !inside(root, daemon) && !same(daemon, root), 'Runner scratch overlaps daemon data');
  return { root, home, app, daemon, profile: path.join(root, 'profile'), managed: path.join(daemon, 'managed'),
    executable: path.join(app, windowsTesterProduct + '.exe'), uninstaller: path.join(app, 'Uninstall ' + windowsTesterProduct + '.exe') };
}

export function assertTesterRegistration(rows, paths, version) {
  assert.match(version, versionPattern);
  const installs = rows.filter(row => row.kind === 'install');
  const uninstalls = rows.filter(row => row.kind === 'uninstall');
  assert(installs.length > 0 && uninstalls.length > 0 && rows.every(row => row.user === true && row.app === tester &&
    (row.kind === 'install' || row.kind === 'uninstall')), 'Expected only the per-user Tester registrations');
  for (const install of installs) {
    assert(same(install.location, paths.app) && install.shortcut === windowsTesterProduct && !install.menu,
      'Tester installation or shortcut registration differs from this scope');
  }
  for (const uninstall of uninstalls) {
    const command = `"${paths.uninstaller}" /currentuser`;
    assert(uninstall.name === windowsTesterProduct && uninstall.version === version &&
      same(uninstall.command, command) && same(uninstall.quiet, command + ' /S'),
    'Tester uninstall registration differs from the observed installer');
  }
}

// No receipt is made here. Account detach, idle-work verification and graceful
// shutdown belong to the caller, before this scope removes native state.
export async function runWindowsAcceptanceScope(paths, ops, run) {
  assert.equal((await ops.registry()).length, 0, 'The disposable login already has a Lucidity installer registration');
  await ops.assertTaskAbsent();
  await ops.assertShortcuts();
  await ops.assertProcessesExited();
  assert(!await ops.exists(paths.daemon) && !await ops.exists(paths.app) && !await ops.exists(paths.profile),
    'The disposable Windows profile, install and daemon roots must start empty');
  let installed, updater;
  const scope = {
    ...paths,
    async install(input, version) {
      assert.match(version, versionPattern);
      if (installed) {
        assertTesterRegistration(await ops.registry(), paths, installed.version);
        assert.equal(await ops.installerDigest(), installed.digest, 'The previous uninstaller changed');
      } else assert.equal((await ops.registry()).length, 0, 'The Tester registration appeared before installation');
      await ops.assertShortcuts(installed ? paths.executable : undefined);
      await ops.assertAppExited();
      await ops.assertOwnedTrees();
      const binary = await ops.install(input);
      const rows = await ops.registry();
      assertTesterRegistration(rows, paths, version);
      installed = { version, digest: await ops.installerDigest() };
      return binary;
    },
    async recordUpdater(release) {
      assert(installed, 'Verify the installed Tester before observing its daemon');
      const next = await ops.ownedUpdater(release);
      const state = await next.inspect();
      assert.equal(state.version, 'previous', 'Expected the exact observed Windows updater definition');
      updater = next;
    },
  };
  try {
    return await run(scope);
  } finally {
    const rows = await ops.registry();
    const daemonExists = await ops.exists(paths.daemon);
    if (installed) {
      assertTesterRegistration(rows, paths, installed.version);
      assert.equal(await ops.installerDigest(), installed.digest, 'The observed uninstaller changed');
    } else {
      assert(rows.length === 0 && !await ops.exists(paths.app), 'An unobserved Windows installation requires review');
    }
    if (!updater) {
      assert(!daemonExists, 'Unobserved Windows daemon data requires review');
    }
    await ops.assertShortcuts(installed ? paths.executable : undefined);
    await ops.assertOwnedTrees();
    await ops.assertProcessesExited(updater?.launcher);
    if (updater) {
      const state = await updater.inspect();
      assert.equal(state.running, false, 'The observed Windows updater is still active');
      await updater.detach();
    }
    await ops.assertTaskAbsent();
    if (installed) await ops.uninstall(installed);
    assert.equal((await ops.registry()).length, 0, 'Tester installer registration remains after cleanup');
    await ops.assertShortcuts();
    assert(!await ops.exists(paths.app), 'Tester installation directory remains after uninstall');
    await ops.assertProcessesExited(updater?.launcher);
    await ops.assertOwnedTrees();
    if (daemonExists) await ops.remove(paths.daemon);
    await ops.remove(paths.root);
    await ops.assertTaskAbsent();
    assert(!await ops.exists(paths.daemon) && !await ops.exists(paths.root), 'Windows acceptance data remains after cleanup');
  }
}

export async function windowsAcceptancePowerShellEnv(source, systemRoot, canonicalize = realpath) {
  assert(/^[a-z]:\\[^:;%"<>|?*\x00-\x1f]+$/i.test(systemRoot) && path.normalize(systemRoot) === systemRoot,
    'Expected a canonical Windows SystemRoot');
  const modules = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'Modules');
  const canonical = await canonicalize(modules);
  assert(same(canonical, modules), 'Windows PowerShell system modules resolved outside their expected path');
  const names = ['PATH', 'ComSpec', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)',
    'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
  return { ...Object.fromEntries(names.filter(key => source[key] !== undefined).map(key => [key, source[key]])),
    SystemRoot: systemRoot, WINDIR: systemRoot, PSModulePath: canonical };
}

const encodedPowerShell = script =>
  ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')];

function boundedPowerShell(script) {
  const args = encodedPowerShell(script);
  assert(args.at(-1).length <= 24_000, 'Windows acceptance command exceeds its input limit');
  return args;
}

export function windowsAcceptanceScopeArgs(script, input) {
  // The payload carries scoped paths and process markers. Keep it as data and
  // leave room for the executable and flags in the Windows command line.
  const data = Buffer.from(JSON.stringify(input), 'utf8').toString('base64');
  return boundedPowerShell(`$ErrorActionPreference = 'Stop'
$scope = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}')) | ConvertFrom-Json
${script}`);
}

const scratchPhases = [
  'scratch path decoding',
  'scratch directory inspection',
  'scratch ACL construction',
  'scratch ACL write',
  'scratch ACL readback',
  'scratch ACL verified',
];

export function windowsAcceptanceScratchArgs(root, expectedSid) {
  assert.match(expectedSid, localSid, 'Expected a per-user Windows login SID');
  const data = Buffer.from(root, 'utf8').toString('base64');
  return boundedPowerShell(`$ErrorActionPreference = 'Stop'
[Console]::WriteLine('${scratchPhases[0]}')
$root = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))
[Console]::WriteLine('${scratchPhases[1]}')
$sid = [System.Security.Principal.WindowsIdentity]::GetCurrent().User
if ($sid.Value -cne '${expectedSid}') { throw 'Unexpected scratch owner identity' }
$attributes = [IO.File]::GetAttributes($root)
if (($attributes -band [IO.FileAttributes]::ReparsePoint) -or
    -not ($attributes -band [IO.FileAttributes]::Directory)) { throw 'Invalid private scratch' }
$item = [IO.DirectoryInfo]::new($root)
[Console]::WriteLine('${scratchPhases[2]}')
$acl = [System.Security.AccessControl.DirectorySecurity]::new()
$acl.SetOwner($sid)
$acl.SetAccessRuleProtection($true, $false)
$inheritance = [System.Security.AccessControl.InheritanceFlags]::ContainerInherit -bor [System.Security.AccessControl.InheritanceFlags]::ObjectInherit
$rights = [System.Security.AccessControl.FileSystemRights]::FullControl
$rule = [System.Security.AccessControl.FileSystemAccessRule]::new($sid, $rights, $inheritance,
  [System.Security.AccessControl.PropagationFlags]::None, [System.Security.AccessControl.AccessControlType]::Allow)
$acl.AddAccessRule($rule)
[Console]::WriteLine('${scratchPhases[3]}')
$item.SetAccessControl($acl)
[Console]::WriteLine('${scratchPhases[4]}')
$actual = $item.GetAccessControl()
$rules = $actual.GetAccessRules($true, $true, [System.Security.Principal.SecurityIdentifier])
if ($actual.GetOwner([System.Security.Principal.SecurityIdentifier]).Value -cne $sid.Value -or
    -not $actual.AreAccessRulesProtected -or $rules.Count -ne 1 -or $rules[0].IsInherited -or
    $rules[0].IdentityReference.Value -cne $sid.Value -or $rules[0].AccessControlType -ne $rule.AccessControlType -or
    $rules[0].FileSystemRights -ne $rights -or $rules[0].InheritanceFlags -ne $inheritance -or
    $rules[0].PropagationFlags -ne $rule.PropagationFlags) { throw 'Unexpected private scratch ACL' }
[Console]::WriteLine('${scratchPhases[5]}')
`);
}

function powershellAt(binary, env, report) {
  const run = (operation, executable, args, input, timeout = 15_000, phases = []) => new Promise((resolve, reject) => {
    assert(same(executable, binary), 'Expected the system Windows PowerShell executable');
    report(operation);
    const child = execFile(binary, args, { env, windowsHide: true, maxBuffer: 16_384, timeout }, (error, stdout) => {
      const trace = phases.length === 0 ? [] : stdout.split(/\r?\n/).filter(phase => phases.includes(phase));
      for (const phase of trace) report(phase);
      if (error) {
        const phase = trace.length ? ' at ' + trace.at(-1) : '';
        reject(new Error(`Windows acceptance ${operation} ${error.killed ? 'timed out' : 'failed'}${phase}`));
      } else if (trace.length !== phases.length || trace.some((phase, index) => phase !== phases[index])) {
        reject(new Error(`Windows acceptance ${operation} did not verify its ACL phases`));
      } else resolve(stdout.trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  const command = (operation, script, input, timeout) =>
    run(operation, binary, windowsAcceptanceScopeArgs(script, input), undefined, timeout);
  const login = () => {
    report('login identity (direct)');
    try {
      return execFileSync(binary,
        ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
        { env, encoding: 'utf8', maxBuffer: 16_384, timeout: 15_000, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch (error) {
      throw new Error(`Windows acceptance login identity ${error.code === 'ETIMEDOUT' ? 'timed out' : 'failed'}`);
    }
  };
  const secureScratch = (root, sid) =>
    run('private scratch setup', binary, windowsAcceptanceScratchArgs(root, sid), undefined, 15_000, scratchPhases);
  return { command, run, login, secureScratch };
}

const registrations = String.raw`
$rows = @()
function Value([string]$name) {
  return $key.GetValue($name, $null, [Microsoft.Win32.RegistryValueOptions]::DoNotExpandEnvironmentNames)
}
$keys = @(
  @{ kind = 'install'; path = 'Software\' },
  @{ kind = 'uninstall'; path = 'Software\Microsoft\Windows\CurrentVersion\Uninstall\' }
)
foreach ($hive in @('CurrentUser', 'LocalMachine')) {
  foreach ($view in @('Registry64', 'Registry32')) {
    $base = [Microsoft.Win32.RegistryKey]::OpenBaseKey($hive, $view)
    try {
      foreach ($app in $scope.apps) {
        foreach ($spec in $keys) {
          $key = $base.OpenSubKey($spec.path + $app)
          if ($null -eq $key) { continue }
          try {
            $rows += @{
              app = $app; kind = $spec.kind; user = ($hive -eq 'CurrentUser')
              location = Value 'InstallLocation'; shortcut = Value 'ShortcutName'; menu = Value 'MenuDirectory'
              name = Value 'DisplayName'; version = Value 'DisplayVersion'
              command = Value 'UninstallString'; quiet = Value 'QuietUninstallString'
            }
          } finally { $key.Dispose() }
        }
      }
    } finally { $base.Dispose() }
  }
}
ConvertTo-Json -InputObject @($rows) -Compress
`;

async function existing(path) {
  try { return await lstat(path); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
}

async function rejectLinks(root) {
  if (!await existing(root)) return;
  const pending = [root];
  let count = 0;
  while (pending.length) {
    const folder = pending.pop();
    assert(same(await realpath(folder), folder), 'A Windows acceptance directory redirects outside its path');
    for (const item of await readdir(folder, { withFileTypes: true })) {
      assert(++count <= 100_000 && (item.isDirectory() || item.isFile()), 'Unexpected link or unbounded acceptance directory');
      if (item.isDirectory()) pending.push(path.join(folder, item.name));
    }
  }
}

/** Use a disposable hosted login. Only a protected acceptance scenario may
 * supply approved installer inputs and perform authenticated observations. */
export async function withWindowsAcceptanceCleanup(run, { report = () => {} } = {}) {
  const env = process.env;
  assert(process.platform === 'win32' && process.arch === 'x64' && env.GITHUB_ACTIONS === 'true' &&
    env.RUNNER_ENVIRONMENT === 'github-hosted' && env.RUNNER_OS === 'Windows' && env.RUNNER_ARCH === 'X64',
  'Require a disposable GitHub-hosted Windows x64 login');
  const home = await realpath(userInfo().homedir);
  assert(same(await realpath(env.USERPROFILE), home), 'Expected the runner login home');
  const temp = await realpath(env.RUNNER_TEMP);
  const systemRoot = await realpath(env.SystemRoot);
  const ps = path.join(systemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  const childEnv = await windowsAcceptancePowerShellEnv(env, systemRoot);
  const { command, run: runPowerShell, login, secureScratch } = powershellAt(ps, childEnv, report);
  const sid = login();
  assert.match(sid, localSid, 'Expected a per-user Windows login SID');
  const task = `Lucidity-Updater-${sid}`;
  const { assertWindowsTaskAbsent } = await import('../../apps/daemon/dist/updates/windowsBootstrapService.js');
  const { assertPrivateControlPath } = await import('../../apps/daemon/dist/updates/privateControlPath.js');
  const { windowsTaskTeardown } = await import('../../apps/daemon/dist/updates/windowsTaskRegistration.js');
  const { windowsUpdateServicePlan } = await import('../../apps/daemon/dist/updates/windowsService.js');
  const { stoppedOwnership } = await import('../../apps/daemon/dist/updates/stoppedOwnership.js');
  const { readUpdateBootstrap } = await import('../../apps/daemon/dist/updates/bootstrapConfig.js');
  const { retainedSupervisorNode } = await import('../../apps/daemon/dist/updates/bundledRuntime.js');
  const { preparedDaemonRuntime } = await import('../../apps/daemon/dist/updates/installer.js');
  const root = await mkdtemp(path.join(temp, 'windows-acceptance-'));
  const paths = windowsAcceptancePaths(temp, home, root);
  const created = await lstat(root);

  const assertTaskAbsent = () => assertWindowsTaskAbsent(ps, task, (binary, args) =>
    runPowerShell('updater task absence', binary, args));
  const assertProcessesExited = async (launcher = '', daemon = paths.daemon) => {
    await command('process and service inspection', String.raw`
function Scoped([string]$value) {
  return $value.IndexOf($scope.root, [StringComparison]::OrdinalIgnoreCase) -ge 0 -or
    ($scope.daemon -ne '' -and $value.IndexOf($scope.daemon, [StringComparison]::OrdinalIgnoreCase) -ge 0) -or
    ($scope.launcher -ne '' -and $value.Contains($scope.launcher))
}
foreach ($process in (Get-CimInstance Win32_Process -OperationTimeoutSec 10)) {
  if ($process.ProcessId -ne $PID -and ((Scoped $process.ExecutablePath) -or (Scoped $process.CommandLine))) {
    throw 'A process still uses the Windows acceptance scope'
  }
}
foreach ($service in (Get-CimInstance Win32_Service -OperationTimeoutSec 10)) {
  if (Scoped $service.PathName) { throw 'Unexpected service registration' }
}
`, { root: paths.root, daemon, launcher }, 25_000);
  };
  const registry = async () => {
    const rows = JSON.parse(await command('installer registration inspection', registrations, { apps: ids }));
    assert(Array.isArray(rows), 'Invalid Windows installer inventory');
    return rows;
  };
  const assertShortcuts = (target = '') => command('Tester shortcut inspection', String.raw`
$shell = New-Object -ComObject WScript.Shell
foreach ($folder in @('Desktop', 'Programs')) {
  $parent = [Environment]::GetFolderPath($folder)
  if (-not $parent) { throw 'Missing per-user shortcut location' }
  $link = Join-Path $parent $scope.name
  try { $item = Get-Item -LiteralPath $link -Force } catch [System.Management.Automation.ItemNotFoundException] { continue }
  if ($scope.target -eq '' -or $item.PSIsContainer -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint) -or
      $shell.CreateShortcut($link).TargetPath -ine $scope.target) { throw 'Unexpected Tester shortcut' }
}
`, { name: windowsTesterProduct + '.lnk', target });
  async function installerDigest() {
    await assertPrivateControlPath(paths.app, true, true);
    await assertPrivateControlPath(paths.executable, false, true);
    const executable = await assertPrivateControlPath(paths.uninstaller, false, true);
    assert(executable.size > 0 && executable.size <= 64 * 1024 ** 2, 'Invalid scoped uninstaller size');
    return fileDigest(paths.uninstaller, 'sha256', 'hex', executable.size);
  }
  try {
    await secureScratch(root, sid);
    report('private scratch ownership');
    const rootIdentity = await assertPrivateControlPath(root, true, true);
    assert(rootIdentity.dev === created.dev && rootIdentity.ino === created.ino, 'Private scratch directory changed during setup');
    let daemonIdentity;
    return await runWindowsAcceptanceScope(paths, {
      registry, exists: existing, installerDigest, assertTaskAbsent, assertProcessesExited, assertShortcuts,
      assertAppExited: () => assertProcessesExited('', ''),
      async install({ directory, installer }) {
        return installWindows({ directory, installer, destination: paths.app, executable: path.basename(paths.executable),
          env: { ...childEnv, GITHUB_ACTIONS: env.GITHUB_ACTIONS, RUNNER_ENVIRONMENT: env.RUNNER_ENVIRONMENT,
            RUNNER_OS: env.RUNNER_OS, RUNNER_TEMP: temp } });
      },
      async ownedUpdater({ daemon, seal }) {
        assert.match(daemon, versionPattern);
        assert.match(seal, /^[a-f0-9]{64}$/);
        const configPath = path.join(paths.managed, 'bootstrap.json');
        await assertPrivateControlPath(configPath, false, true);
        const config = readUpdateBootstrap(configPath);
        assert(same(config.directory, paths.managed) && config.release.version === daemon &&
          config.bundledRuntime?.manifestSha256 === seal &&
          inside(path.join(paths.daemon, 'desktop-bootstrap'), config.bundledRuntime.directory),
        'The updater does not use the observed bundled daemon');
        const node = await retainedSupervisorNode(config);
        const { cwd } = await preparedDaemonRuntime(path.join(paths.managed, 'runtimes'), config.release);
        const supervisorEntry = path.join(cwd, 'dist', 'updateService.js');
        await assertPrivateControlPath(supervisorEntry, false, true);
        const plan = windowsUpdateServicePlan({ home, node, supervisorEntry, configPath,
          logs: path.join(paths.daemon, 'logs'), userSid: sid, systemRoot });
        const launcher = Buffer.from(plan.supportFiles[0].contents, 'utf16le').toString('base64');
        const withStoppedOwnership = await stoppedOwnership({ directory: paths.managed, daemonDirectory: paths.daemon,
          assertProcessesExited: () => assertProcessesExited(launcher) });
        daemonIdentity ??= await assertPrivateControlPath(paths.daemon, true, true);
        const teardown = windowsTaskTeardown({ sid, name: task, systemRoot, previous: plan.contents, withStoppedOwnership },
          (binary, script, input) => runPowerShell('updater task ownership or detach', binary, encodedPowerShell(script), input));
        return { ...teardown, launcher };
      },
      async assertOwnedTrees() {
        report('scoped directory ownership');
        for (const [directory, expected] of [[paths.root, rootIdentity], [paths.daemon, daemonIdentity]]) {
          if (!await existing(directory) && directory === paths.daemon && !expected) continue;
          const actual = await assertPrivateControlPath(directory, true, true);
          assert(expected && actual.dev === expected.dev && actual.ino === expected.ino, 'Windows acceptance root identity changed');
          await rejectLinks(directory);
        }
      },
      async uninstall(installed) {
        assertTesterRegistration(await registry(), paths, installed.version);
        assert.equal(await installerDigest(), installed.digest, 'The observed uninstaller changed at cleanup');
        await assertShortcuts(paths.executable);
        await command('Tester uninstall', String.raw`
$process = Start-Process -FilePath $scope.exe -WorkingDirectory $scope.root -ArgumentList '/currentuser', '/S' -Wait -PassThru
if ($process.ExitCode -ne 0) { throw 'Scoped Tester uninstall failed' }
`, { exe: paths.uninstaller, root: paths.root }, 120_000);
      },
      remove: root => rm(root, { recursive: true }),
    }, run);
  } finally {
    // Preflight can fail before the callback. Remove only an empty scratch in
    // that case and preserve any install state that refused verified cleanup.
    const current = await existing(root);
    if (current) {
      assert(current.isDirectory() && !current.isSymbolicLink() && current.dev === created.dev &&
        current.ino === created.ino && same(await realpath(root), root), 'Refuse to remove a replaced scratch directory');
      await rmdir(root).catch(error => { if (!['ENOENT', 'ENOTEMPTY'].includes(error.code)) throw error; });
    }
  }
}
