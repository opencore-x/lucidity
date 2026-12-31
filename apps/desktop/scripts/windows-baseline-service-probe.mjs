import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const launchBlocked = 'Baseline probe stopped before the Windows task launch';
const feedUrl = 'https://api.lucidity.my/computer-releases/catalogs/internal.json';

// This runs before the pinned CLI imports its scheduler and network modules.
// The real task can be registered, inspected and removed. It cannot run.
async function restrictSetup(feed, stopMessage) {
  const { default: childProcess } = await import('node:child_process');
  const { syncBuiltinESMExports } = await import('node:module');
  const { win32 } = await import('node:path');
  const execute = childProcess.execFileSync;
  childProcess.execFileSync = (command, args, options) => {
    if (win32.basename(command).toLowerCase() === 'schtasks.exe' && /^\/run$/i.test(args?.[0]))
      throw Error(stopMessage);
    return execute(command, args, options);
  };
  syncBuiltinESMExports();

  const request = globalThis.fetch;
  globalThis.fetch = (url, options) => {
    const headers = new Headers(options?.headers);
    if (String(url) !== feed || (options?.method ?? 'GET') !== 'GET' || options?.credentials !== 'omit' ||
        options?.redirect !== 'error' || headers.has('Authorization') || headers.has('Cookie'))
      throw Error('Baseline probe blocked an unexpected network request');
    return request(url, options);
  };
}

export function baselinePreload() {
  const source = `await (${restrictSetup})(${JSON.stringify(feedUrl)}, ${JSON.stringify(launchBlocked)});`;
  return `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`;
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
  const home = homedir();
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
  await mkdir(directory);

  const apiUrl = 'http://127.0.0.1:1';
  let childExit;
  let stderr = '';
  const setup = new DesktopDaemonSetup({ payload, retained: join(directory, 'desktop-bootstrap'), managed,
    apiUrl: manifest.apiUrl, view: () => { throw Error('Pairing is out of scope for this probe'); },
    launch(executable, args) {
      const keys = ['HOME', 'PATH', 'USER', 'TMPDIR', 'LANG', 'SystemRoot', 'ComSpec', 'ProgramFiles',
        'ProgramFiles(x86)', 'USERPROFILE', 'LOCALAPPDATA', 'APPDATA', 'TEMP', 'TMP'];
      const env = Object.fromEntries(keys.filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]]));
      const child = spawn(executable, ['--import', baselinePreload(), ...args], {
        env: { ...env, LUCIDITY_API_URL: apiUrl }, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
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
    const registered = await windowsTaskState(powershell, task, join(managed, 'windows-updater.xml'));
    if (registered.registered) {
      assert(registered.matches && !registered.running, 'Refusing to remove a foreign or running task');
      execFileSync(scheduler, ['/Delete', '/TN', task, '/F'], { windowsHide: true, timeout: 10_000 });
    }
    await assertWindowsTaskAbsent(powershell, task);
    await rm(directory, { recursive: true, force: true });
    console.log('native-task-and-profile-clean');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await run().catch(() => { console.error('Windows baseline service probe failed.'); process.exitCode = 1; });
}
