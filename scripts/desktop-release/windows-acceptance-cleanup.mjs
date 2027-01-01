import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { constants } from 'node:fs';
import { copyFile, lstat, mkdtemp, readdir, realpath, rm, rmdir } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { join, win32 as path } from 'node:path';
import { windowsTesterProduct } from '../../apps/desktop/scripts/installer-config.mjs';
import { installWindows } from './install-windows.mjs';
import { fileDigest } from './runtime-artifacts.mjs';
import { inventoryInspection, inventoryObservations, inventoryPhases } from './windows-acceptance-inventory.mjs';
import { parseWindowsRegistryInventory, registryInspection, registryPhases, testerKey }
  from './windows-acceptance-registry.mjs';
import { shortcutInspection, shortcutObservations, shortcutPhases } from './windows-acceptance-shortcuts.mjs';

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
  assert(installs.length > 0 && uninstalls.length > 0 && rows.every(row => row.user === true && row.app === testerKey &&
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

export function windowsAcceptanceUpdater(managed, { inspect, detach }, withStoppedOwnership, launcher) {
  return { inspect, detach, launcher, async stop() {
    const { stopWindowsManagedSupervisor } = await import('../../apps/daemon/dist/updates/windowsManagedShutdown.js');
    await stopWindowsManagedSupervisor(managed, {
      inspect,
      assertStopped: () => withStoppedOwnership(async () => {}),
    });
  } };
}

async function uninstallerDigest(file, assertPrivateControlPath) {
  const { size } = await assertPrivateControlPath(file, false, true);
  assert(size > 0 && size <= 64 * 1024 ** 2, 'Invalid scoped uninstaller size');
  return fileDigest(file, 'sha256', 'hex', size);
}

// NSIS normally starts a temporary copy and exits. Run the verified copy
// outside the app so it can remove the original. The final _?= argument
// disables that handoff and must stay unquoted even when the path has spaces.
export async function uninstallWindowsTester(paths, installed, {
  env, report, assertPrivateControlPath, launch,
}) {
  assert.equal(paths.app, join(paths.root, 'app'), 'Unexpected Tester uninstall target');
  const copy = join(paths.root, 'tester-uninstall.exe');
  await copyFile(paths.uninstaller, copy, constants.COPYFILE_EXCL);
  assert.equal(await uninstallerDigest(copy, assertPrivateControlPath), installed.digest, 'The uninstaller copy changed');
  report('Tester uninstall');
  const child = launch(copy, ['/currentuser', '/S', `_?=${paths.app}`], {
    argv0: `"${copy}"`, windowsVerbatimArguments: true, windowsHide: true,
    cwd: paths.root, env, stdio: 'ignore', timeout: 120_000,
  });
  const [code, signal] = await once(child, 'close');
  assert(!child.killed, 'Scoped Tester uninstall timed out');
  assert(signal === null && code === 0, 'Scoped Tester uninstall failed');
  report('Tester uninstaller exited successfully');
}

// The caller verifies idle work and removes the exact account pairing before
// stopping the recorded updater. Native teardown verifies ownership again.
export async function runWindowsAcceptanceScope(paths, ops, run, mayTeardown = () => true) {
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
      assert(!updater, 'The Windows updater has already been recorded');
      const next = await ops.ownedUpdater(release);
      const state = await next.inspect();
      assert.equal(state.version, 'previous', 'Expected the exact observed Windows updater definition');
      updater = next;
    },
    async assertUpdaterRunning() {
      assert(updater, 'Expected the recorded Windows updater');
      await ops.assertOwnedTrees();
      const state = await updater.inspect();
      assert(state.version === 'previous' && state.running === true, 'The recorded Windows updater changed or stopped');
    },
    async stopUpdater() {
      assert(updater, 'Expected the recorded Windows updater before shutdown');
      await ops.assertOwnedTrees();
      await ops.assertAppExited();
      await updater.stop();
    },
  };
  async function teardown() {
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
    await ops.assertTaskAbsent();
    await ops.assertOwnedTrees();
    if (daemonExists) await ops.remove(paths.daemon);
    await ops.remove(paths.root);
    await ops.assertTaskAbsent();
    assert(!await ops.exists(paths.daemon) && !await ops.exists(paths.root), 'Windows acceptance data remains after cleanup');
  }
  let completed = false;
  try {
    const result = await run(scope);
    completed = true;
    return result;
  } finally {
    if (mayTeardown()) await teardown();
    else assert(!completed, 'Windows acceptance teardown did not have verified account and process cleanup');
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

const cleanupModules = {
  utility: 'Microsoft.PowerShell.Utility',
};

function modulePhases(module) {
  return [`import stock PowerShell ${module}`, `stock PowerShell ${module} loaded`];
}

export function windowsAcceptanceModuleArgs(args, modules, systemModules) {
  const flags = ['-NoProfile', '-NonInteractive', '-EncodedCommand'];
  assert(args.length === 4 && flags.every((flag, index) => args[index] === flag),
    'Expected a bounded Windows PowerShell script');
  const script = Buffer.from(args[3], 'base64');
  assert(script.length % 2 === 0 && script.toString('base64') === args[3], 'Invalid encoded Windows cleanup script');
  assert(new Set(modules).size === modules.length &&
    modules.every(module => Object.hasOwn(cleanupModules, module)), 'Unexpected Windows cleanup module');
  const expected = Buffer.from(systemModules, 'utf8').toString('base64');
  const imports = modules.map(module => {
    const name = cleanupModules[module];
    const [start, loaded] = modulePhases(module);
    return `[Console]::WriteLine('${start}')
Import-Module -Name ([IO.Path]::Combine($stockModules, '${name}', '${name}.psd1')) -ErrorAction Stop
[Console]::WriteLine('${loaded}')`;
  });
  return boundedPowerShell(`$ErrorActionPreference = 'Stop'
$stockModules = [IO.Path]::Combine($PSHOME, 'Modules')
if ($stockModules -ine [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${expected}'))) {
  throw 'Unexpected stock Windows PowerShell module path'
}
$env:PSModulePath = $stockModules
$PSModuleAutoLoadingPreference = 'None'
${imports.join('\n')}
${script.toString('utf16le')}`);
}

const scopeInputPhase = 'cleanup input decoding';

export function windowsAcceptanceScopeArgs(script, input) {
  // The payload carries scoped paths and process markers. Keep it as data and
  // leave room for the executable and flags in the Windows command line.
  const names = new Set();
  const entries = Object.entries(input).map(([name, value]) => {
    assert(/^[a-z][a-z0-9]*$/i.test(name) && typeof value === 'string' && !names.has(name.toLowerCase()),
      'Invalid Windows acceptance input field');
    names.add(name.toLowerCase());
    const data = Buffer.from(value, 'utf8').toString('base64');
    return `  ${name} = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String('${data}'))`;
  });
  return boundedPowerShell(`$ErrorActionPreference = 'Stop'
$PSModuleAutoLoadingPreference = 'None'
[Console]::WriteLine('${scopeInputPhase}')
$scope = @{
${entries.join('\n')}
}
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
$PSModuleAutoLoadingPreference = 'None'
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
  const run = (operation, executable, args, input, { timeout = 15_000, phases = [], modules = [], observations = [] } = {}) => new Promise((resolve, reject) => {
    assert(same(executable, binary), 'Expected the system Windows PowerShell executable');
    const commandArgs = modules.length ? windowsAcceptanceModuleArgs(args, modules, env.PSModulePath) : args;
    const checkpoints = [...modules.flatMap(modulePhases), ...phases];
    const start = performance.now();
    report(operation);
    const child = execFile(binary, commandArgs, { env, windowsHide: true, maxBuffer: 16_384, timeout }, (error, stdout) => {
      const lines = stdout.split(/\r?\n/);
      const trace = lines.filter(phase => checkpoints.includes(phase) || observations.includes(phase));
      for (const phase of trace) report(phase);
      const completed = trace.filter(phase => checkpoints.includes(phase));
      if (error) {
        const phase = trace.length ? ' at ' + trace.at(-1) : '';
        const reason = error.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER' ? 'output limit exceeded' :
          error.killed ? 'timed out' : 'failed';
        const failure = `${operation} ${reason}${phase} elapsed-ms=${Math.round(performance.now() - start)}`;
        report(failure);
        reject(new Error(`Windows acceptance ${failure}`));
      } else if (completed.length !== checkpoints.length || completed.some((phase, index) => phase !== checkpoints[index])) {
        reject(new Error(`Windows acceptance ${operation} did not complete its checkpoints`));
      } else resolve(lines.filter(line => !trace.includes(line)).join('\n').trim());
    });
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
  const command = (operation, script, input, { phases = [], ...options } = {}) =>
    run(operation, binary, windowsAcceptanceScopeArgs(script, input), undefined, {
      ...options, phases: [scopeInputPhase, ...phases],
    });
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
    run('private scratch setup', binary, windowsAcceptanceScratchArgs(root, sid), undefined, { phases: scratchPhases });
  return { command, run, login, secureScratch };
}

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

export async function assertWindowsAcceptanceTree(directory, expected) {
  const { assertPrivateControlPath } = await import('../../apps/daemon/dist/updates/privateControlPath.js');
  const actual = await assertPrivateControlPath(directory, true, true);
  assert(expected && actual.dev === expected.dev && actual.ino === expected.ino, 'Windows acceptance root identity changed');
  await rejectLinks(directory);
}

/** Use a disposable hosted login. Only a protected acceptance scenario may
 * supply approved installer inputs and perform authenticated observations. */
export async function withWindowsAcceptanceCleanup(run, { report = () => {}, mayTeardown } = {}) {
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
    runPowerShell('updater task absence', binary, args, undefined, { modules: ['utility'] }));
  const assertProcessesExited = (launcher = '', daemon = paths.daemon) =>
    command('process and service inspection', inventoryInspection, { root: paths.root, daemon, launcher },
      { timeout: 25_000, phases: inventoryPhases, observations: inventoryObservations });
  const registry = async () => parseWindowsRegistryInventory(
    await command('installer registration inspection', registryInspection, {}, { phases: registryPhases }));
  const assertShortcuts = (target = '') => command('Tester shortcut inspection', shortcutInspection,
    { home, name: windowsTesterProduct + '.lnk', target }, { phases: shortcutPhases, observations: shortcutObservations });
  async function installerDigest() {
    await assertPrivateControlPath(paths.app, true, true);
    await assertPrivateControlPath(paths.executable, false, true);
    return uninstallerDigest(paths.uninstaller, assertPrivateControlPath);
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
          report,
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
          same(config.bundledRuntime.directory, path.join(paths.daemon, 'desktop-bootstrap', seal)),
        'The updater does not use the observed bundled daemon');
        const { cwd } = await preparedDaemonRuntime(path.join(paths.managed, 'runtimes'), config.release);
        const supervisorEntry = path.join(cwd, 'dist', 'updateService.js');
        await assertPrivateControlPath(supervisorEntry, false, true);
        const node = await retainedSupervisorNode(config, supervisorEntry);
        const plan = windowsUpdateServicePlan({ home, node, supervisorEntry, configPath,
          logs: path.join(paths.daemon, 'logs'), userSid: sid, systemRoot });
        const launcher = Buffer.from(plan.supportFiles[0].contents, 'utf16le').toString('base64');
        const withStoppedOwnership = await stoppedOwnership({ directory: paths.managed, daemonDirectory: paths.daemon,
          assertProcessesExited: () => assertProcessesExited(launcher) });
        daemonIdentity ??= await assertPrivateControlPath(paths.daemon, true, true);
        const teardown = windowsTaskTeardown({ sid, name: task, systemRoot, previous: plan.contents, withStoppedOwnership },
          (binary, script, input) => runPowerShell('updater task ownership or detach', binary, encodedPowerShell(script), input,
            { modules: ['utility'] }));
        return windowsAcceptanceUpdater(paths.managed, teardown, withStoppedOwnership, launcher);
      },
      async assertOwnedTrees() {
        report('scoped directory ownership');
        for (const [directory, expected] of [[paths.root, rootIdentity], [paths.daemon, daemonIdentity]]) {
          if (!await existing(directory) && directory === paths.daemon && !expected) continue;
          await assertWindowsAcceptanceTree(directory, expected);
        }
      },
      async uninstall(installed) {
        assertTesterRegistration(await registry(), paths, installed.version);
        assert.equal(await installerDigest(), installed.digest, 'The observed uninstaller changed at cleanup');
        await assertShortcuts(paths.executable);
        await assertWindowsAcceptanceTree(paths.root, rootIdentity);
        await uninstallWindowsTester(paths, installed, { env: childEnv, report, assertPrivateControlPath, launch: spawn });
      },
      remove: root => rm(root, { recursive: true }),
    }, run, mayTeardown);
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
