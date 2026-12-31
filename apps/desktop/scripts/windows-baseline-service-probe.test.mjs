import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { desktopProcessEnv } from '../../../scripts/desktop-release/rehearsal/desktop-process-env.mjs';
import { baselinePreload, schedulerInspectionsCompleted, safeProbeTrace, safeSchedulerPhaseTrace,
  verifyStockSchedulerEnvironment, timedSchedulerArguments, windowsProbeEnvironment } from './windows-baseline-service-probe.mjs';

test('the shared launcher supplies only the canonical Windows PowerShell system path', () => {
  const SystemRoot = 'D:\\Windows';
  const machine = { COMPUTERNAME: 'test-machine', OS: 'test-os', PROCESSOR_ARCHITECTURE: 'test-arch',
    windir: 'test-windows', SystemDrive: 'test-drive', ProgramData: 'test-program-data',
    ALLUSERSPROFILE: 'test-all-users', PUBLIC: 'test-public' };
  const source = { HOME: 'test-home', SystemRoot, TEMP: 'test-temp', USERDOMAIN: 'test-domain',
    USERNAME: 'test-user', SESSIONNAME: 'test-session', ...machine, PSModulePath: 'D:\\workspace\\modules;D:\\user\\modules',
    GITHUB_TOKEN: 'fixture' };
  const base = { HOME: 'test-home', SystemRoot, TEMP: 'test-temp' };
  assert.deepEqual(desktopProcessEnv(source, { platform: 'darwin' }), base);
  const PSModulePath = 'D:\\Windows\\System32\\WindowsPowerShell\\v1.0\\Modules';
  const resolved = PSModulePath.toLowerCase();
  const resolve = path => {
    assert.equal(path, PSModulePath);
    return resolved;
  };
  const canonical = desktopProcessEnv(source, { platform: 'win32', resolve, includeMachine: false });
  assert.deepEqual(canonical, { ...base, PSModulePath: resolved });
  const launcher = desktopProcessEnv(source, { platform: 'win32', resolve });
  assert.deepEqual(launcher, { ...base, ...machine, PSModulePath: resolved });
  assert.deepEqual(launcher, windowsProbeEnvironment(canonical, 'machine', source));
});

test('the shared launcher rejects ambiguous SystemRoot and redirected modules', () => {
  for (const SystemRoot of [undefined, 'C:Windows', '\\Windows', '\\\\host\\Windows',
    'C:\\Windows;D:\\workspace', 'C:\\Windows\\..\\workspace', 'C:\\%Windows%']) {
    assert.throws(() => desktopProcessEnv({ SystemRoot }, { platform: 'win32', resolve: () => assert.fail('Unexpected path lookup') }),
      /Expected a canonical Windows SystemRoot/);
  }
  const env = { SystemRoot: 'C:\\Windows' };
  assert.throws(() => desktopProcessEnv(env, { platform: 'win32', resolve: () => 'C:\\workspace\\modules' }),
    /resolved outside their expected path/);
  assert.throws(() => desktopProcessEnv(env, { platform: 'win32', resolve: () => { throw Error('private path'); } }),
    error => error.message === 'Windows PowerShell system modules are unavailable');
});

test('the Windows probe accepts only reviewed group names and preserves its canonical module path', () => {
  const base = { PSModulePath: 'stock-modules', USERPROFILE: 'canonical-home' };
  const source = { USERDOMAIN: 'fixture-domain', SESSIONNAME: 'fixture-session', COMPUTERNAME: 'fixture-machine',
    PSModulePath: 'unreviewed-modules', USERPROFILE: 'unreviewed-home', GITHUB_TOKEN: 'fixture-token' };
  assert.deepEqual(windowsProbeEnvironment(base, 'login+session', source),
    { ...base, USERDOMAIN: 'fixture-domain', SESSIONNAME: 'fixture-session' });
  assert.deepEqual(windowsProbeEnvironment(base, 'machine', source), { ...base, COMPUTERNAME: 'fixture-machine' });
  assert.deepEqual(windowsProbeEnvironment(base, 'canonical', source), base);
  for (const bad of [undefined, '', 'PSModulePath', 'login+login', 'login\nos-groups=machine']) {
    assert.throws(() => windowsProbeEnvironment(base, bad, source));
  }
});

test('the Windows probe narrows candidate groups and requires stock task absence with the real launcher', async () => {
  const calls = [];
  const result = await verifyStockSchedulerEnvironment(async (scope, groups, mode) => {
    calls.push([scope, groups, mode]);
    if (mode === 'utility' || groups === null) return true;
    return groups.includes('machine');
  });
  assert.equal(result, 'machine');
  assert.deepEqual(calls, [
    ['system-modules', 'canonical', 'timed'],
    ['system-modules-explicit-utility', 'canonical', 'utility'],
    ['os-groups-full', 'login+session+machine', 'timed'],
    ['os-groups-session+machine', 'session+machine', 'timed'],
    ['os-groups-machine', 'machine', 'timed'],
    ['runner-default', null, 'timed'],
    ['stock-machine', 'machine', 'stock'],
  ]);
  await assert.rejects(verifyStockSchedulerEnvironment(async (_, groups, mode) => mode !== 'stock' || groups === 'canonical'),
    /unmodified read-only inspection did not establish task absence/);
});

test('the scheduler probe requires each expected inspection to succeed within the native command deadline', () => {
  const inspect = (...phase) => phase.map(result => 'baseline-trace scheduler-inspect ' + result);
  assert(schedulerInspectionsCompleted(inspect('start 0', 'ok 11057', 'start 0', 'ok 11202',
    'start 0', 'ok 11111', 'start 0', 'ok 11500'), 4));
  assert(schedulerInspectionsCompleted(inspect('start 0', 'ok 14999')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 293'), 4));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 15001')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'timeout 15037')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'ok 293', 'start 0')));
  assert(!schedulerInspectionsCompleted(inspect('start 0', 'start 0', 'ok 293', 'ok 312'), 2));
});

test('scheduler phase timing preserves the inspection commands and writes only to stderr', () => {
  const script = String.raw`$ErrorActionPreference = 'Stop'
$scheduler = New-Object -ComObject 'Schedule.Service'
$scheduler.Connect()
$taskPath = '\Lucidity-Updater-fixture'
$tasks = @($scheduler.GetFolder('\').GetTasks(1) | Where-Object { $_.Path -ieq $taskPath })
$registered = $tasks.Count -eq 1
$running = @($scheduler.GetRunningTasks(1) | Where-Object { $_.Path -ieq $taskPath }).Count -gt 0
ConvertTo-Json -InputObject @{ registered = [bool]$registered; running = [bool]$running } -Compress`;
  const flags = ['-NoProfile', '-NonInteractive', '-EncodedCommand'];
  const encode = value => Buffer.from(value, 'utf16le').toString('base64');
  const timed = timedSchedulerArguments([...flags, encode(script)]);
  assert.deepEqual(timed.slice(0, 3), flags);
  const decoded = Buffer.from(timed[3], 'base64').toString('utf16le');
  assert.deepEqual([...decoded.matchAll(/scheduler-phase ([\w-]+) (?:start|ok) /g)].map(match => match[1]),
    ['startup', 'com-create', 'com-create', 'com-connect', 'com-connect', 'folder-tasks', 'folder-tasks',
      'running-tasks', 'running-tasks', 'json', 'json']);
  assert.equal(decoded.split('\n').filter(line =>
    !line.startsWith('[Console]::Error.WriteLine') && !line.includes('$__schedulerClock')).join('\n'), script);
  const explicit = Buffer.from(timedSchedulerArguments([...flags, encode(script)], true)[3], 'base64').toString('utf16le');
  assert.deepEqual(explicit.split('\n').filter(line => !decoded.split('\n').includes(line)), [
    "[Console]::Error.WriteLine('scheduler-phase utility-import start 0')",
    "Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop",
    "[Console]::Error.WriteLine('scheduler-phase utility-import ok ' + $__schedulerClock.ElapsedMilliseconds)",
  ]);
  assert(explicit.indexOf('scheduler-phase utility-import ok') < explicit.indexOf('scheduler-phase com-create start'));
  assert.throws(() => timedSchedulerArguments([...flags, encode(script.replace('$scheduler.Connect()\n', ''))]));
  assert.throws(() => timedSchedulerArguments(['-Command', 'unexpected']));
});

test('timed scheduler inspection emits only fixed markers from partial or failed commands', () => {
  assert.deepEqual(safeSchedulerPhaseTrace([
    'scheduler-phase startup ok 163',
    'scheduler-phase utility-import ok 287',
    'scheduler-phase com-create start 0',
    'scheduler-phase com-create ok 11135',
    'scheduler-phase com-connect start 0',
    'unreviewed command output',
    'scheduler-phase private ok 5',
    'scheduler-phase folder-tasks ok 1 with private task data',
  ].join('\r\n')), [
    'scheduler-phase startup ok 163',
    'scheduler-phase utility-import ok 287',
    'scheduler-phase com-create start 0',
    'scheduler-phase com-create ok 11135',
    'scheduler-phase com-connect start 0',
  ]);
});

test('the probe preload blocks native task launch and permits only the public catalog read', () => {
  const stub = `globalThis.fetch = async () => new Response('catalog-fixture');`;
  const program = `
    import assert from 'node:assert/strict';
    import { execFileSync } from 'node:child_process';
    assert.throws(() => execFileSync('C:/fixture-nonexistent/schtasks.exe', ['/Run']),
      /Baseline probe stopped before the Windows task launch/);
    const feed = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';
    const options = { credentials: 'omit', redirect: 'error' };
    assert.equal(await (await fetch(feed, options)).text(), 'catalog-fixture');
    for (const [url, request] of [[feed, { ...options, method: 'POST' }],
      [feed, { ...options, headers: { Authorization: 'fixture' } }],
      ['https://api.lucidity.my/api/users/me', options]]) {
      assert.throws(() => fetch(url, request), /Baseline probe blocked an unexpected network request/);
    }`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`,
    '--import', baselinePreload(), '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.deepEqual(safeProbeTrace(result.stderr).map(line => line.split(' ').slice(1, 3)),
    [['scheduler-launch', 'start'], ['scheduler-launch', 'blocked'], ['catalog-get', 'start'], ['catalog-get', 'ok']]);
});

test('the async scheduler trace preserves native promises and emits fixed outcomes', () => {
  const stub = `
    import cp from 'node:child_process';
    import { promisify } from 'node:util';
    cp.execFile = () => { throw Error('Expected the native promisified path'); };
    cp.execFile[promisify.custom] = (command, args, options) => {
      const payload = Buffer.from(args[1], 'base64').toString('utf16le');
      const result = payload.includes('fixture-timeout') ? Promise.reject(Object.assign(Error('raw error'), { killed: true }))
        : payload.includes('fixture-spawn') ? Promise.reject(Object.assign(Error('raw error'), { code: 'ENOENT' }))
        : payload.includes('fixture-exit') ? Promise.reject(Object.assign(Error('raw error'), { code: 1 }))
        : Promise.resolve({ stdout: 'fixture-output', stderr: 'fixture-private' });
      result.child = 'fixture-child';
      return result;
    };`;
  const program = `
    import assert from 'node:assert/strict';
    import { execFile } from 'node:child_process';
    import { promisify } from 'node:util';
    const run = (mode) => promisify(execFile)('powershell.exe', ['-EncodedCommand',
      Buffer.from("New-Object 'Schedule.Service' " + mode, 'utf16le').toString('base64')], { timeout: 1 });
    const result = run('fixture-ok');
    assert.equal(result.child, 'fixture-child');
    assert.deepEqual(await result, { stdout: 'fixture-output', stderr: 'fixture-private' });
    for (const mode of ['fixture-timeout', 'fixture-spawn', 'fixture-exit']) await assert.rejects(run(mode));`;
  const result = spawnSync(process.execPath, ['--import', `data:text/javascript;base64,${Buffer.from(stub).toString('base64')}`,
    '--import', baselinePreload(), '--input-type=module', '-e', program], { encoding: 'utf8', timeout: 10_000 });
  assert.equal(result.status, 0);
  assert.deepEqual(safeProbeTrace(result.stderr).map(line => line.split(' ')[2]),
    ['start', 'ok', 'start', 'timeout', 'start', 'spawn-failed', 'start', 'other-exit']);
  assert.equal(safeProbeTrace('baseline-trace scheduler-inspect raw-secret 12').length, 0);
});
