import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { lstat, mkdtemp, realpath, rm } from 'node:fs/promises';
import { userInfo } from 'node:os';
import { basename, dirname, isAbsolute, join, relative } from 'node:path';
import { promisify } from 'node:util';
import { nativeAcceptanceWorkflow } from './native-acceptance.mjs';
import { observeNativeInstallation } from './native-acceptance-install.mjs';
import { desktopAcceptanceObservers } from './native-acceptance-observers.mjs';
import { upgradeRetention } from './native-upgrade-retention.mjs';
import { page, until } from './rehearsal/page.mjs';
import { installMacBaseline } from './rehearsal/mac-baseline.mjs';

const command = promisify(execFile);
const updater = 'my.lucidity.updater';
const standalone = 'my.lucidity.daemon';
const repository = 'opencore-x/lucidity';

async function exists(path) {
  try { return await lstat(path); }
  catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return undefined;
  }
}

function inside(root, path) {
  const scope = relative(root, path);
  return isAbsolute(path) && scope && scope !== '..' && !scope.startsWith('../') && !isAbsolute(scope);
}

export function macUpdaterArguments(definition, home) {
  const { Label, ProgramArguments: args, WorkingDirectory } = definition;
  const data = join(home, '.lucidity');
  assert(Label === updater && WorkingDirectory === home && Array.isArray(args) && args.length === 3 &&
    typeof args[0] === 'string' && basename(args[0]) === 'node' && inside(join(data, 'desktop-bootstrap'), args[0]) &&
    typeof args[1] === 'string' && args[1].endsWith('/dist/updateService.js') &&
    inside(join(data, 'managed', 'runtimes'), args[1]) && args[2] === join(data, 'managed', 'bootstrap.json'),
  'Refuse to change a service outside the disposable daemon directory');
  return args;
}

async function disposableDaemon() {
  const home = await realpath(userInfo().homedir);
  assert.equal(await realpath(process.env.HOME), home, 'The background service uses the runner login home');
  const uid = process.getuid();
  const data = join(home, '.lucidity');
  const agents = join(home, 'Library', 'LaunchAgents');
  const definition = join(agents, updater + '.plist');
  const oldDefinition = join(agents, standalone + '.plist');
  const { macJob, assertMacJobDefinition } = await import('../../apps/daemon/dist/updates/desktopMacService.js');
  const { assertMacJobsAbsent } = await import('../../apps/daemon/dist/updates/macBootstrapService.js');
  const { DaemonLease } = await import('../../apps/daemon/dist/daemonLease.js');
  assert(!await exists(data) && !await exists(definition) && !await exists(oldDefinition),
    'The disposable runner must have no Lucidity data or service definitions');
  await assertMacJobsAbsent(uid);

  return {
    home,
    async finish(clean) {
      const info = await exists(data);
      if (info) assert(info.isDirectory() && info.uid === uid && await realpath(data) === data,
        'Refuse to clean an unexpected daemon directory');
      assert(await macJob(uid, standalone) === undefined && !await exists(oldDefinition),
        'Refuse to change a standalone service');
      const loaded = await macJob(uid, updater);
      const plist = await exists(definition);
      if (loaded !== undefined || plist) {
        assert(plist?.isFile() && plist.uid === uid && plist.size <= 16_384 && await realpath(definition) === definition,
          'Refuse to change an unverified launch agent');
        const { stdout } = await command('/usr/bin/plutil', ['-convert', 'json', '-o', '-', definition],
          { timeout: 10_000, maxBuffer: 16_384 });
        const args = macUpdaterArguments(JSON.parse(stdout), home);
        if (loaded !== undefined) {
          assertMacJobDefinition(loaded, definition, args);
          await command('/bin/launchctl', ['bootout', `gui/${uid}/${updater}`], { timeout: 60_000 });
        }
        await assertMacJobsAbsent(uid);
      }
      const leasePath = join(data, 'daemon-owner.sqlite');
      if (await exists(leasePath)) {
        assert.equal(await realpath(leasePath), leasePath, 'Unexpected daemon lease location');
        await until(() => {
          try {
            const lease = new DaemonLease(data, { existingOnly: true });
            lease.close();
            return true;
          } catch (error) {
            if (!String(error.message).startsWith('Lucidity is already running for this configuration.')) throw error;
            return false;
          }
        }, 30_000);
      }
      if (clean) {
        if (plist) await rm(definition);
        if (info) await rm(data, { recursive: true });
      }
    },
  };
}

async function closeAll(cleanup) {
  let failed = false;
  for (const close of cleanup.reverse()) {
    try { await close(); } catch { failed = true; }
  }
  if (failed) throw Error('Could not close the disposable native processes');
}

async function withMacBrowser(source, inspect) {
  const env = process.env;
  assert(process.platform === 'darwin' && ['arm64', 'x64'].includes(process.arch) &&
    env.RUNNER_ARCH === (process.arch === 'arm64' ? 'ARM64' : 'X64') &&
    env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted',
  'Authenticated native acceptance currently requires a disposable hosted Mac');
  assert(env.GITHUB_REPOSITORY === repository && env.GITHUB_EVENT_NAME === 'workflow_dispatch' &&
    env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_SHA === source.commit &&
    env.GITHUB_WORKFLOW_SHA === source.commit && env.GITHUB_WORKFLOW_REF === `${repository}/${nativeAcceptanceWorkflow}@refs/heads/main`,
  'Use the exact reviewed main candidate in the hosted native acceptance workflow');
  const daemon = await disposableDaemon();
  const chrome = await mkdtemp(join(await realpath(env.RUNNER_TEMP), 'acceptance-chrome-'));
  const profile = join(chrome, 'profile');
  const cleanup = [];
  let clean = false;
  try {
    const browser = await page('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
      ['--headless=new', '--no-first-run', '--no-default-browser-check', '--user-data-dir=' + profile, 'about:blank'],
      profile, 'about:blank', cleanup);
    async function openDesktop(installed, reopen) {
      const exits = [];
      assert(inside(dirname(chrome), installed.profile) && installed.daemonData === join(daemon.home, '.lucidity'),
        'Expected the disposable Desktop profile and runner daemon data');
      try {
        const app = await page(installed.binary, [], installed.profile, 'lucidity-code://app/index.html', exits, { reopen });
          return { app, async close(saveDrafts) {
            if (saveDrafts) await app.closeWindow();
            await closeAll(exits);
          } };
      } catch (error) {
        await closeAll(exits);
        throw error;
      }
    }
    const result = await inspect({ browser, openDesktop, home: daemon.home, scratch: chrome });
    clean = true;
    return result;
  } finally {
    try {
      await closeAll(cleanup);
      await rm(chrome, { recursive: true });
    } finally {
      await daemon.finish(clean);
    }
  }
}

export async function observeMacReadiness({ source, baseline, identity, stage, report }) {
  return withMacBrowser(source, async ({ browser, openDesktop, home, scratch }) => {
    const installed = await installMacBaseline(baseline);
    const observers = desktopAcceptanceObservers({ browser, openDesktop, identity, daemon: baseline.daemon, stage, report });
    try {
      await observers.candidate({ ...installed, home, profile: join(scratch, 'desktop'), daemonData: join(home, '.lucidity') });
    } finally {
      await observers.finish();
    }
  });
}

export async function observeMacAcceptance({ source, candidate, baseline, identity, stage, report }) {
  return withMacBrowser(source, ({ browser, openDesktop, home }) => {
    const observers = desktopAcceptanceObservers({
      browser, openDesktop, identity, daemon: source.daemon, baselineDaemon: baseline?.daemon, stage, report,
      retention: baseline ? upgradeRetention() : undefined,
    });
    return observeNativeInstallation({ version: source.version, candidate, baseline, macRunnerHome: home }, observers);
  });
}
