import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { CONFIG_DIR, LOGS_DIR } from '../dist/config.js';
import { createSetupServer } from '../dist/setup/server.js';
import { UpdateBootstrapSchema } from '../dist/updates/bootstrapConfig.js';
import { prepareDesktopUpdateService } from '../dist/updates/desktopSetupService.js';
import { preparedDaemonRuntime } from '../dist/updates/installer.js';
import { assertWindowsTaskAbsent, windowsTaskState } from '../dist/updates/windowsBootstrapService.js';
import { windowsUpdateServicePlan } from '../dist/updates/windowsService.js';

function serviceError(message) {
  if (typeof message !== 'string') return 'start-background-rejected';
  if (/^Command failed: [^\r\n]*\bschtasks\.exe /i.test(message)) {
    if (/^Command failed: [^\r\n]*\bschtasks\.exe \/Create\b/i.test(message)) return 'scheduler-register-failed';
    if (/^Command failed: [^\r\n]*\bschtasks\.exe \/Run\b/i.test(message)) return 'scheduler-start-failed';
  }
  if (message === 'Existing Windows updater task does not match the saved Lucidity definition.') return 'scheduler-definition-mismatch';
  if (message === 'Bootstrap release is not approved by the current signed catalog') return 'catalog-rejected-on-retry';
  if (message === 'This setup session is unavailable. Run lucidity setup again.') return 'setup-session-rejected';
  if (message === 'Unrecognized setup host.') return 'setup-host-rejected';
  if (message === 'Finish connecting your account first.') return 'setup-config-missing';
  return 'start-background-rejected';
}

async function run() {
  assert(process.platform === 'win32' && process.env.RUNNER_ENVIRONMENT === 'github-hosted' &&
    process.env.LUCIDITY_WINDOWS_START_FIXTURE === '1');
  const { home, config, accepted, rejected, restored } = JSON.parse(await readFile(process.argv[2], 'utf8'));
  assert.equal(homedir(), home);
  assert.equal(CONFIG_DIR, join(home, '.lucidity'));
  console.log('fixture-home-verified');
  const seed = UpdateBootstrapSchema.parse(config);
  assert(seed.bundledRuntime);
  const apiUrl = 'https://setup.example.com';
  assert.equal(seed.feedUrl, 'https://updates.example.com/stable.json');

  const systemRoot = process.env.SystemRoot ?? 'C:\\Windows';
  const powershell = join(systemRoot, 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const scheduler = join(systemRoot, 'System32/schtasks.exe');
  const userSid = execFileSync(powershell,
    ['-NoProfile', '-NonInteractive', '-Command', '[System.Security.Principal.WindowsIdentity]::GetCurrent().User.Value'],
    { encoding: 'utf8', timeout: 10_000, windowsHide: true }).trim();
  console.log('fixture-identity-read');
  const task = `Lucidity-Updater-${userSid}`;
  // This job owns a disposable VM. Refuse to touch any existing registration.
  const inspectionStarted = performance.now();
  try { await assertWindowsTaskAbsent(powershell, task); }
  catch (error) {
    const timedOut = error?.code === 'ETIMEDOUT' || (error?.killed && performance.now() - inspectionStarted >= 14_950);
    console.log(timedOut ? 'fixture-inspection-timeout' : 'fixture-inspection-failed');
    throw error;
  }

  const realFetch = globalThis.fetch;
  let catalog = accepted;
  globalThis.fetch = async input => {
    assert.equal(String(input), seed.feedUrl, 'Unexpected fixture network request');
    return new Response(catalog);
  };
  const configPath = join(seed.directory, 'bootstrap.json');
  let definition;
  try {
    console.log('prepare');
    const install = await prepareDesktopUpdateService(seed);
    const { cwd } = await preparedDaemonRuntime(join(seed.directory, 'runtimes'), seed.release);
    const plan = windowsUpdateServicePlan({ home, systemRoot, userSid, configPath, logs: LOGS_DIR,
      node: join(seed.bundledRuntime.directory, 'node.exe'), supervisorEntry: join(cwd, 'dist/updateService.js') });
    definition = plan.path;
    console.log('bootstrap-prepared');

    await mkdir(CONFIG_DIR, { recursive: true });
    await writeFile(join(CONFIG_DIR, 'config.json'), JSON.stringify({ apiUrl, apiKey: 'luc_fixture' }), { flag: 'wx' });
    const setup = await createSetupServer({ app: true, apiUrl, background: { install } });
    console.log('setup-listening');
    const start = () => realFetch(`${setup.origin}/api/start-background`, {
      method: 'POST', body: '{}', signal: AbortSignal.timeout(60_000),
      headers: { Origin: setup.origin, 'X-Setup-Token': setup.token, 'Content-Type': 'application/json' },
    });
    try {
      catalog = rejected;
      const response = await start();
      const refused = await response.json();
      if (response.status !== 400 || refused.error !== 'Bootstrap release is not approved by the current signed catalog') {
        console.log(response.ok ? 'unexpected-start' : serviceError(refused.error));
        throw Error('Unexpected start-background refusal');
      }
      await assertWindowsTaskAbsent(powershell, task);
      console.log('catalog-rejected');

      catalog = restored;
      console.log('retry');
      const retry = await start().catch(() => {
        console.log('start-background-transport-failed');
        throw Error('Setup request failed');
      });
      const result = await retry.json();
      if (!retry.ok || result.ok !== true) {
        console.log(serviceError(result.error));
        throw Error('Start-background retry failed');
      }
      const marker = join(seed.directory, 'fixture-started');
      const deadline = Date.now() + 20_000;
      while (!await access(marker).then(() => true, () => false)) {
        assert(Date.now() < deadline, 'Fixture supervisor never ran');
        await pause(250);
      }
      assert.equal(await readFile(marker, 'utf8'), 'fixture only');
      console.log('supervisor-started');
    } finally {
      setup.server.closeAllConnections();
      await new Promise(resolve => setup.server.close(() => resolve()));
    }
  } catch (error) {
    const codes = ['EACCES', 'EPERM', 'ENOENT', 'EINVAL', 'ERR_SQLITE_ERROR'];
    if (codes.includes(error?.code)) console.log(`fixture-${error.code.toLowerCase()}`);
    if (error?.message === 'Bundled runtime root must be canonical') console.log('fixture-bundle-path');
    if (error?.message === 'Installation parent must be canonical') console.log('fixture-installation-path');
    throw error;
  } finally {
    const deadline = Date.now() + 15_000;
    let found = await windowsTaskState(powershell, task, definition);
    while (found.registered && found.matches && found.running && Date.now() < deadline) {
      await pause(500);
      found = await windowsTaskState(powershell, task, definition);
    }
    if (found.registered) {
      assert(found.matches && !found.running, 'Refusing to remove a foreign or running task');
      execFileSync(scheduler, ['/Delete', '/TN', task, '/F'], { timeout: 10_000, windowsHide: true });
    }
    await assertWindowsTaskAbsent(powershell, task);
    console.log('scheduler-restored');
  }
}

// Keep fixture paths, runtime errors and the private loopback handoff out of CI logs.
await run().catch(() => { process.exitCode = 1; });
