import assert from 'node:assert/strict';
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { appendFile, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { desktopProcessEnv } from '../../../scripts/desktop-release/rehearsal/desktop-process-env.mjs';

const launchBlocked = 'Baseline probe stopped before the Windows task launch';
const feedUrl = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';
const schedulerTimeoutMs = 15_000;
const startBackgroundTimeoutMs = 60_000;

// This runs before the pinned CLI imports its scheduler and network modules.
// The real task can be registered, inspected and removed. It cannot run.
async function restrictSetup(feed, stopMessage) {
  const { default: childProcess } = await import('node:child_process');
  const { syncBuiltinESMExports } = await import('node:module');
  const { win32 } = await import('node:path');
  const { promisify } = await import('node:util');
  const emit = (phase, outcome, started) => {
    process.stderr.write(`baseline-trace ${phase} ${outcome} ${Math.round(performance.now() - started)}\n`);
  };
  const failure = (error, timeout, started) => {
    if (error?.code === 'ETIMEDOUT' || (error?.killed && timeout > 0 && performance.now() - started >= timeout - 50)) return 'timeout';
    if (['ENOENT', 'EACCES', 'EPERM', 'EINVAL', 'EAGAIN', 'ENOMEM', 'EMFILE', 'ENFILE', 'UNKNOWN'].includes(error?.code))
      return 'spawn-failed';
    if (error?.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return 'output-limit';
    return 'other-exit';
  };
  const executable = command => win32.basename(command).toLowerCase();
  const executeAsync = childProcess.execFile;
  const tracedExecFile = (...args) => executeAsync(...args);
  Object.defineProperty(tracedExecFile, promisify.custom, { value(command, args, options) {
    const encoded = args?.indexOf('-EncodedCommand');
    const script = encoded >= 0 ? Buffer.from(args[encoded + 1] ?? '', 'base64').toString('utf16le') : '';
    if (executable(command) !== 'powershell.exe' || !script.includes("'Schedule.Service'"))
      return executeAsync[promisify.custom](command, args, options);
    const started = performance.now();
    emit('scheduler-inspect', 'start', started);
    const result = executeAsync[promisify.custom](command, args, options);
    void result.then(() => emit('scheduler-inspect', 'ok', started),
      error => emit('scheduler-inspect', failure(error, options?.timeout, started), started));
    return result;
  } });
  childProcess.execFile = tracedExecFile;

  const executeSync = childProcess.execFileSync;
  childProcess.execFileSync = (command, args, options) => {
    const binary = executable(command);
    let phase;
    if (binary === 'powershell.exe' && args?.includes('[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'))
      phase = 'windows-identity';
    if (binary === 'schtasks.exe') {
      const action = args?.[0]?.toLowerCase();
      phase = { '/create': 'scheduler-register', '/change': 'scheduler-change', '/run': 'scheduler-launch' }[action] ?? 'scheduler-command';
    }
    if (!phase) return executeSync(command, args, options);
    const started = performance.now();
    emit(phase, 'start', started);
    if (phase === 'scheduler-launch') {
      emit(phase, 'blocked', started);
      throw Error(stopMessage);
    }
    try {
      const result = executeSync(command, args, options);
      emit(phase, 'ok', started);
      return result;
    } catch (error) {
      emit(phase, failure(error, options?.timeout, started), started);
      throw error;
    }
  };
  syncBuiltinESMExports();

  const request = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    const headers = new Headers(options?.headers);
    if (String(url) !== feed || (options?.method ?? 'GET') !== 'GET' || options?.credentials !== 'omit' ||
        options?.redirect !== 'error' || headers.has('Authorization') || headers.has('Cookie'))
      throw Error('Baseline probe blocked an unexpected network request');
    const started = performance.now();
    emit('catalog-get', 'start', started);
    return request(url, options).then(response => {
      emit('catalog-get', response.ok ? 'ok' : 'http-error', started);
      return response;
    }, error => {
      emit('catalog-get', error?.name === 'TimeoutError' ? 'timeout' : 'network-error', started);
      throw error;
    });
  };
}

export function baselinePreload() {
  const source = `await (${restrictSetup})(${JSON.stringify(feedUrl)}, ${JSON.stringify(launchBlocked)});`;
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
}

export function safeProbeTrace(stderr) {
  return stderr.split(/\r?\n/).filter(line =>
    /^baseline-trace (scheduler-(inspect|register|change|launch|command)|windows-identity|catalog-get) (start|ok|blocked|timeout|spawn-failed|output-limit|other-exit|http-error|network-error) \d{1,8}$/.test(line));
}

export function schedulerInspectionsCompleted(trace, expected = 1) {
  const prefix = 'baseline-trace scheduler-inspect ';
  const inspections = trace.filter(line => line.startsWith(prefix)).map(line => line.slice(prefix.length));
  return inspections.length === expected * 2 && inspections.every((result, index) =>
    index % 2 === 0 ? /^start \d+$/.test(result) :
      /^ok \d+$/.test(result) && Number(result.slice(3)) <= schedulerTimeoutMs);
}

function schedulerControl(node, scope, env) {
  const module = new URL('../../daemon/dist/updates/windowsBootstrapService.js', import.meta.url).href;
  const program = `
    import { execFileSync } from 'node:child_process';
    import { join } from 'node:path';
    import { assertWindowsTaskAbsent } from ${JSON.stringify(module)};
    const powershell = join(process.env.SystemRoot ?? 'C:\\\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
    const sid = execFileSync(powershell, ['-NoProfile', '-NonInteractive', '-Command',
      '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
      { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
    await assertWindowsTaskAbsent(powershell, 'Lucidity-Updater-' + sid);`;
  const result = spawnSync(node, ['--import', baselinePreload(), '--input-type=module', '-e', program], {
    env, encoding: 'utf8', timeout: 32_000, windowsHide: true,
  });
  const trace = safeProbeTrace(result.stderr ?? '');
  for (const line of trace) console.log(`${scope} ${line}`);
  const outcome = result.error?.code === 'ETIMEDOUT' ? 'control-timeout' : result.error ? 'control-spawn-failed'
    : result.status === 0 ? 'control-ok' : 'control-exit';
  console.log(`${scope} ${outcome}`);
  return outcome === 'control-ok' && schedulerInspectionsCompleted(trace);
}

const schedulerPhases = [
  ['com-create', "$scheduler = New-Object -ComObject 'Schedule.Service'"],
  ['com-connect', '$scheduler.Connect()'],
  ['folder-tasks', "$tasks = @($scheduler.GetFolder("],
  ['running-tasks', '$running = @($scheduler.GetRunningTasks('],
  ['json', 'ConvertTo-Json -InputObject '],
];

function timedPowerShellLine(phase, line) {
  return [
    `[Console]::Error.WriteLine('scheduler-phase ${phase} start 0')`,
    '$__schedulerClock.Restart()',
    line,
    `[Console]::Error.WriteLine('scheduler-phase ${phase} ok ' + $__schedulerClock.ElapsedMilliseconds)`,
  ];
}

export function timedSchedulerArguments(args, importUtility = false) {
  assert.deepEqual(args.slice(0, 3), ['-NoProfile', '-NonInteractive', '-EncodedCommand']);
  assert.equal(args.length, 4);
  const script = Buffer.from(args[3], 'base64').toString('utf16le');
  const found = [];
  const instrumented = script.split(/\r?\n/).flatMap(line => {
    const phase = schedulerPhases.find(([, prefix]) => line.startsWith(prefix))?.[0];
    if (!phase) return [line];
    found.push(phase);
    const timed = timedPowerShellLine(phase, line);
    if (importUtility && phase === 'com-create') {
      timed.unshift(...timedPowerShellLine('utility-import',
        "Import-Module -Name ([IO.Path]::Combine($PSHOME, 'Modules', 'Microsoft.PowerShell.Utility', 'Microsoft.PowerShell.Utility.psd1')) -ErrorAction Stop"));
    }
    return timed;
  });
  assert.deepEqual(found, schedulerPhases.map(([phase]) => phase));
  const startup = "[Console]::Error.WriteLine('scheduler-phase startup ok ' + [long](([DateTime]::UtcNow - [Diagnostics.Process]::GetCurrentProcess().StartTime.ToUniversalTime()).TotalMilliseconds))";
  instrumented.unshift(startup, '$__schedulerClock = [Diagnostics.Stopwatch]::new()');
  return [...args.slice(0, 3), Buffer.from(instrumented.join('\n'), 'utf16le').toString('base64')];
}

export function safeSchedulerPhaseTrace(stderr) {
  return stderr.split(/\r?\n/).filter(line =>
    /^scheduler-phase (startup|utility-import|com-create|com-connect|folder-tasks|running-tasks|json) (start|ok) \d{1,8}$/.test(line));
}

async function inspectScheduler(scope, env, command, args, mode = 'timed') {
  const started = performance.now();
  let stderr = '';
  let outcome = 'inspection-failed';
  try {
    const commandArgs = mode === 'stock' ? args : timedSchedulerArguments(args, mode === 'utility');
    const result = await promisify(execFile)(command, commandArgs,
      { env, timeout: schedulerTimeoutMs, maxBuffer: 16_384, windowsHide: true });
    stderr = result.stderr;
    outcome = 'inspection-ok';
    return result.stdout;
  } catch (error) {
    stderr = typeof error?.stderr === 'string' ? error.stderr : '';
    if (error?.killed && performance.now() - started >= schedulerTimeoutMs - 50) outcome = 'inspection-timeout';
    throw error;
  } finally {
    for (const line of safeSchedulerPhaseTrace(stderr)) console.log(`${scope} ${line}`);
    console.log(`${scope} ${outcome} ${Math.round(performance.now() - started)}`);
  }
}

// These are fixed OS-provided values on the disposable hosted Windows runner.
// The shared launcher still constructs PSModulePath independently.
const osGroups = new Map([
  ['login', ['USERNAME', 'USERDOMAIN', 'USERDOMAIN_ROAMINGPROFILE', 'USERDNSDOMAIN', 'LOGONSERVER']],
  ['session', ['SESSIONNAME', 'HOMEDRIVE', 'HOMEPATH']],
  ['machine', ['COMPUTERNAME', 'OS', 'PROCESSOR_ARCHITECTURE', 'windir', 'SystemDrive', 'ProgramData', 'ALLUSERSPROFILE', 'PUBLIC']],
]);

const groupLabel = groups => groups.join('+') || 'canonical';

export function windowsProbeEnvironment(base, selection, source = process.env) {
  assert(typeof selection === 'string', 'Missing Windows preflight environment selection');
  const groups = selection === 'canonical' ? [] : selection.split('+');
  assert(new Set(groups).size === groups.length && groups.every(group => osGroups.has(group)),
    'Invalid Windows preflight environment selection');
  const env = { ...base };
  for (const key of groups.flatMap(group => osGroups.get(group))) {
    if (source[key] !== undefined) env[key] = source[key];
  }
  return env;
}

export async function selectStockSchedulerEnvironment(inspect) {
  const all = [...osGroups.keys()];
  const candidates = new Set();
  const canonicalPassed = await inspect('system-modules', 'canonical', 'timed');
  await inspect('system-modules-explicit-utility', 'canonical', 'utility');
  if (canonicalPassed) candidates.add('canonical');
  if (await inspect('os-groups-full', groupLabel(all), 'timed')) {
    let narrowed = all;
    for (const group of all) {
      const remaining = narrowed.filter(candidate => candidate !== group);
      const label = groupLabel(remaining);
      const passed = remaining.length ? await inspect('os-groups-' + label, label, 'timed') : canonicalPassed;
      if (passed) narrowed = remaining;
    }
    candidates.add(groupLabel(narrowed));
    candidates.add(groupLabel(all));
  }
  // The standard runner environment is a read-only reference, never a candidate.
  await inspect('runner-default', null, 'timed');
  if (!candidates.size) candidates.add('canonical');
  for (const label of candidates) {
    if (await inspect('stock-' + label, label, 'stock')) return label;
  }
  throw Error('The unmodified read-only inspection did not establish task absence');
}

function classify(message) {
  const exact = new Map([
    [launchBlocked, 'task-launch-boundary-reached'],
    ['Bootstrap release is not approved by the current signed catalog', 'catalog-rejected'],
    ['Release feed is unavailable or exceeds the size limit', 'catalog-unavailable'],
    ['Baseline probe blocked an unexpected network request', 'network-request-blocked'],
    ['Existing Windows updater task does not match the saved Lucidity definition.', 'scheduler-definition-mismatch'],
    ['Finish connecting your account first.', 'setup-config-missing'],
  ]);
  const known = exact.get(message);
  if (known) return known;
  if (typeof message === 'string' && /^Command failed: [^\r\n]*\bschtasks\.exe \/Create\b/i.test(message))
    return 'scheduler-register-failed';
  return 'setup-error-unclassified';
}

async function run(diagnoseOnly) {
  assert(process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.GITHUB_REPOSITORY === 'opencore-x/lucidity' && process.env.GITHUB_EVENT_NAME === 'pull_request');
  const { assertWindowsTaskAbsent, windowsTaskState } = await import('../../daemon/dist/updates/windowsBootstrapService.js');
  const home = await realpath(homedir());
  console.log(home === homedir() ? 'runner-home-canonical' : 'runner-home-canonicalized');
  const apiUrl = 'http://127.0.0.1:1';
  const canonicalEnv = { ...desktopProcessEnv(), USERPROFILE: home, LUCIDITY_API_URL: apiUrl };
  const env = diagnoseOnly ? canonicalEnv : windowsProbeEnvironment(canonicalEnv, process.env.BASELINE_OS_GROUPS);
  const powershell = join(env.SystemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const sid = execFileSync(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { env, encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
  const task = `Lucidity-Updater-${sid}`;

  if (diagnoseOnly) {
    const selection = await selectStockSchedulerEnvironment(async (scope, label, mode) => {
      const inspectionEnv = label === null ? undefined : windowsProbeEnvironment(canonicalEnv, label);
      try {
        await assertWindowsTaskAbsent(powershell, task,
          (command, args) => inspectScheduler(scope, inspectionEnv, command, args, mode));
        console.log(`${scope} task-absence-verified`);
        return true;
      } catch {
        console.log(`${scope} task-absence-unverified`);
        return false;
      }
    });
    console.log(`stock-launcher-selected ${selection}`);
    await appendFile(process.env.GITHUB_OUTPUT, `os-groups=${selection}\n`);
    return;
  }

  const { DesktopDaemonSetup } = await import('../src/daemonSetup.ts');
  const directory = join(home, '.lucidity');
  const managed = join(directory, 'managed');
  const payload = join(process.env.RUNNER_TEMP, 'baseline', 'app', 'resources', 'daemon-setup');
  const manifest = JSON.parse(await readFile(join(payload, 'manifest.json'), 'utf8'));
  assert(manifest.platform === 'win32-x64' && manifest.bootstrap.release.version === '0.19.0' &&
    manifest.apiUrl === 'https://api.lucidity.build' && manifest.bootstrap.feedUrl === feedUrl);
  console.log('published-manifest-read');

  const scheduler = join(env.SystemRoot, 'System32/schtasks.exe');
  const execute = promisify(execFile);
  const inspectTask = async (command, args) => (await execute(command, args,
    { env, timeout: schedulerTimeoutMs, maxBuffer: 16_384, windowsHide: true })).stdout;

  const base = { ...env };
  delete base.PSModulePath;
  schedulerControl(process.execPath, 'runner-control baseline', base);
  const runnerControlPassed = schedulerControl(process.execPath, 'runner-control system-modules', env);
  await assertWindowsTaskAbsent(powershell, task, (command, args) =>
    inspectScheduler('pinned-preflight', env, command, args, 'stock'));
  console.log('pinned-preflight task-absence-verified');

  await mkdir(directory);
  let publishedNode;
  let bundledControlPassed = false;
  let publishedInspectionPassed = false;
  let childExit;
  let stderr = '';
  const setup = new DesktopDaemonSetup({ payload, retained: join(directory, 'desktop-bootstrap'), managed,
    apiUrl: manifest.apiUrl, view: () => { throw Error('Pairing is out of scope for this probe'); },
    launch(executable, args) {
      publishedNode = executable;
      const child = spawn(executable, ['--import', baselinePreload(), ...args], {
        env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
      });
      childExit = once(child, 'close').catch(() => {});
      child.stderr.setEncoding('utf8');
      child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4096); });
      return child;
    },
  });

  try {
    await setup.withSession(async call => {
      const state = await call('state');
      assert(state.background === true && state.existing === false);
      console.log('published-cli-setup-listening');
      await writeFile(join(directory, 'config.json'), JSON.stringify({ apiUrl, apiKey: 'luc_fixture' }), { flag: 'wx' });
      let result;
      const started = performance.now();
      try { await call('start-background'); }
      catch (error) { result = error?.name === 'TimeoutError' ? 'start-background-timeout' : classify(error?.message); }
      const elapsed = performance.now() - started;
      console.log(`start-background-duration-ms ${Math.round(elapsed)}`);
      console.log(result ?? 'unexpected-start-response');
      assert.equal(result, 'task-launch-boundary-reached');
      assert(elapsed <= startBackgroundTimeoutMs, 'Guarded startup exceeded the app request deadline');
      const registered = await windowsTaskState(powershell, task, join(managed, 'windows-updater.xml'), inspectTask);
      assert(registered.registered && registered.matches && !registered.running);
      console.log('native-task-registered-and-idle');
    });
  } catch (error) {
    if (error?.message === 'Setup exited.') console.log(classify(stderr.trim().split(/\r?\n/).at(-1)));
    throw error;
  } finally {
    await childExit;
    const trace = safeProbeTrace(stderr);
    for (const line of trace) console.log(`published-cli ${line}`);
    // The pinned fresh install inspects twice before the catalog recheck, then
    // once on each side of task registration.
    publishedInspectionPassed = schedulerInspectionsCompleted(trace, 4);
    const registered = await windowsTaskState(powershell, task, join(managed, 'windows-updater.xml'), inspectTask);
    if (registered.registered) {
      assert(registered.matches && !registered.running, 'Refusing to remove a foreign or running task');
      execFileSync(scheduler, ['/Delete', '/TN', task, '/F'], { env, windowsHide: true, timeout: 10_000 });
    }
    await assertWindowsTaskAbsent(powershell, task, inspectTask);
    try {
      // The pinned executable lives in the retained setup directory.
      if (publishedNode) bundledControlPassed = schedulerControl(publishedNode, 'published-node-control launcher', env);
    } finally {
      await rm(directory, { recursive: true, force: true });
      console.log('native-task-and-profile-clean');
    }
  }
  console.log('scheduler-verification', `runner-${runnerControlPassed ? 'pass' : 'fail'}`,
    `published-${publishedInspectionPassed ? 'pass' : 'fail'}`, `bundled-${bundledControlPassed ? 'pass' : 'fail'}`);
  assert(runnerControlPassed && publishedInspectionPassed && bundledControlPassed,
    'System module path did not complete every expected scheduler inspection within its command deadline');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const diagnoseOnly = process.argv[2] === '--diagnose-preflight';
  await run(diagnoseOnly).catch(() => {
    console.error(diagnoseOnly ? 'Windows task preflight diagnosis failed.' : 'Windows baseline service probe failed.');
    process.exitCode = 1;
  });
}
