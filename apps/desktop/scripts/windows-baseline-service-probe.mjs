import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { desktopProcessEnv, windowsSchedulerKeys } from '../../../scripts/desktop-release/rehearsal/desktop-process-env.mjs';

const launchBlocked = 'Baseline probe stopped before the Windows task launch';
const feedUrl = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';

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
  return {
    ok: outcome === 'control-ok' && trace.some(line => line.startsWith('baseline-trace scheduler-inspect ok ')),
    inspectionTimedOut: trace.some(line => line.startsWith('baseline-trace scheduler-inspect timeout ')),
  };
}

const windowsCandidates = ['windir', 'SystemDrive', 'ProgramData', 'USERNAME', 'USERDOMAIN'];

export function compareSchedulerEnvironment(source, base, inspect) {
  const results = new Map();
  function check(keys) {
    const label = keys.join('+') || 'baseline';
    if (!results.has(label)) {
      const additions = Object.fromEntries(keys.map(key => [key, source[key]]));
      results.set(label, inspect(label, { ...base, ...additions }));
    }
    return results.get(label);
  }

  const baseline = check([]);
  if (baseline.ok) return [];
  assert(baseline.inspectionTimedOut, 'Baseline did not reproduce the scheduler inspection timeout');
  if (source.windir !== undefined) {
    const lower = check(['windir']);
    const upper = check(['WINDIR']);
    if (lower.ok || upper.ok) return [lower.ok ? 'windir' : 'WINDIR'];
  }

  let keys = windowsCandidates.filter(key => source[key] !== undefined);
  if (!check(keys).ok && source.PSModulePath !== undefined) keys = [...keys, 'PSModulePath'];
  assert(check(keys).ok, 'Reviewed Windows environment keys did not restore scheduler inspection');
  // Remove one key at a time and reuse results. Each successful removal shortens
  // the set. Check the remaining keys again after each change.
  for (let i = 0; i < keys.length;) {
    const remaining = keys.filter((_, index) => index !== i);
    if (check(remaining).ok) {
      keys = remaining;
      i = 0;
    } else {
      i++;
    }
  }
  return keys;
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

async function run() {
  assert(process.platform === 'win32' && process.arch === 'x64' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.GITHUB_REPOSITORY === 'opencore-x/lucidity' && process.env.GITHUB_EVENT_NAME === 'pull_request');
  const { DesktopDaemonSetup } = await import('../src/daemonSetup.ts');
  const { assertWindowsTaskAbsent, windowsTaskState } = await import('../../daemon/dist/updates/windowsBootstrapService.js');
  const home = await realpath(homedir());
  console.log(home === homedir() ? 'runner-home-canonical' : 'runner-home-canonicalized');
  const directory = join(home, '.lucidity');
  const managed = join(directory, 'managed');
  const payload = join(process.env.RUNNER_TEMP, 'baseline', 'app', 'resources', 'daemon-setup');
  const manifest = JSON.parse(await readFile(join(payload, 'manifest.json'), 'utf8'));
  assert(manifest.platform === 'win32-x64' && manifest.bootstrap.release.version === '0.19.0' &&
    manifest.apiUrl === 'https://api.lucidity.build' && manifest.bootstrap.feedUrl === feedUrl);
  console.log('published-manifest-read');

  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const scheduler = join(systemRoot, 'System32/schtasks.exe');
  const sid = execFileSync(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { encoding: 'utf8', windowsHide: true, timeout: 10_000 }).trim();
  const task = `Lucidity-Updater-${sid}`;
  await assertWindowsTaskAbsent(powershell, task);

  const apiUrl = 'http://127.0.0.1:1';
  const env = { ...desktopProcessEnv(), USERPROFILE: home, LUCIDITY_API_URL: apiUrl };
  const base = { ...env };
  for (const key of windowsSchedulerKeys) delete base[key];
  let comparisonFailed = false;
  try {
    const keys = compareSchedulerEnvironment(process.env, base,
      (label, env) => schedulerControl(process.execPath, `runner-control ${label}`, env));
    console.log(`scheduler-environment-selected ${keys.join('+') || 'baseline'}`);
    assert(keys.every(key => windowsSchedulerKeys.includes(key)), 'The comparison needed a key outside the launcher allowlist');
  } catch {
    comparisonFailed = true;
    console.log('scheduler-environment-unresolved');
  }
  await mkdir(directory);
  let publishedNode;
  let bundledControlPassed = false;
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
      try { await call('start-background'); }
      catch (error) { result = classify(error?.message); }
      console.log(result ?? 'unexpected-start-response');
      assert.equal(result, 'task-launch-boundary-reached');
      const registered = await windowsTaskState(powershell, task, join(managed, 'windows-updater.xml'));
      assert(registered.registered && registered.matches && !registered.running);
      console.log('native-task-registered-and-idle');
    });
  } catch (error) {
    if (error?.message === 'Setup exited.') console.log(classify(stderr.trim().split(/\r?\n/).at(-1)));
    throw error;
  } finally {
    await childExit;
    for (const line of safeProbeTrace(stderr)) console.log(`published-cli ${line}`);
    const registered = await windowsTaskState(powershell, task, join(managed, 'windows-updater.xml'));
    if (registered.registered) {
      assert(registered.matches && !registered.running, 'Refusing to remove a foreign or running task');
      execFileSync(scheduler, ['/Delete', '/TN', task, '/F'], { windowsHide: true, timeout: 10_000 });
    }
    await assertWindowsTaskAbsent(powershell, task);
    try {
      // The pinned executable lives in the retained setup directory.
      if (publishedNode) bundledControlPassed = schedulerControl(publishedNode, 'published-node-control launcher', env).ok;
    } finally {
      await rm(directory, { recursive: true, force: true });
      console.log('native-task-and-profile-clean');
    }
  }
  assert(!comparisonFailed, 'Scheduler comparison failed');
  assert(bundledControlPassed, 'The launcher environment did not pass the bundled Node control');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run().catch(() => { console.error('Windows baseline service probe failed.'); process.exitCode = 1; });
}
