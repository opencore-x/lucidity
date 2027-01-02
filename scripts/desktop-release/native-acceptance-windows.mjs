import assert from 'node:assert/strict';
import { lstat } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { observeManagedDesktop } from './native-acceptance-observers.mjs';
import { upgradeRetention } from './native-upgrade-retention.mjs';
import { approval, desktopPairing } from './rehearsal/flow.mjs';
import { page, until } from './rehearsal/page.mjs';
import { withWindowsAcceptanceCleanup } from './windows-acceptance-cleanup.mjs';

const version = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

async function checkedInstaller(release, stat, requireSize) {
  assert.match(release.version, version);
  assert.match(release.daemon, version);
  assert(path.isAbsolute(release.path) && path.basename(release.path) === release.installer.path,
    'Expected the exact staged Windows installer filename');
  assert.match(release.installer.path, /^[A-Za-z0-9][A-Za-z0-9._-]{0,155}\.exe$/);
  assert.match(release.installer.sha512, /^[A-Za-z0-9+/]{86}==$/);
  assert.match(release.daemonSetupSha256, /^[a-f0-9]{64}$/);
  assert.equal(typeof release.verifyInstalled, 'function', 'Require the verified Windows setup seal reader');
  const file = await stat(release.path);
  assert(file.isFile() && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 1024 ** 3,
    'Expected a bounded staged Windows installer');
  if (requireSize) assert.equal(file.size, release.installer.size, 'Windows baseline size differs from its reviewed receipt');
  return { release, input: {
    directory: path.dirname(release.path),
    installer: { name: release.installer.path, size: file.size, sha512: release.installer.sha512 },
  } };
}

async function install(scope, { release, input }, stage, description) {
  stage(`install the ${description}`);
  const binary = await scope.install(input, release.version);
  assert.equal(binary, scope.executable, 'Installer returned a different Windows executable');
  stage(`verify the installed ${description} seal`);
  const seal = await release.verifyInstalled(path.join(scope.app, 'resources'));
  assert.equal(seal, release.daemonSetupSha256, 'Installed daemon seal differs from the verified installer');
  return seal;
}

function assertPairing(observed, account, previous) {
  assert(observed?.account === account && observed.device && observed.computer && observed.pairedAt,
    'Expected the observed Windows account, device and pairing');
  if (previous) assert(['account', 'device', 'computer', 'pairedAt'].every(key => previous[key] === observed[key]),
    'The upgraded Windows Desktop changed the observed pairing');
}

// Failed authenticated scenarios leave the installation intact for inspection.
// Successful scenarios complete only after the scope proves native teardown.
async function runWindowsScenario({ source, candidate, baseline, identity, stage: reportStage = () => {}, report }, {
  withinScope, openSession, stat = lstat, observe = observeManagedDesktop, makeRetention = upgradeRetention,
}) {
  assert(identity?.account && identity?.user && identity?.ticket, 'Require a disposable sign-in account');
  const target = candidate && await checkedInstaller({ ...candidate, version: source.version, daemon: source.daemon }, stat);
  const prior = baseline && await checkedInstaller(baseline, stat, true);
  const first = prior ?? target;
  const upgrading = Boolean(prior && target);
  if (upgrading) {
    assert(prior.release.version.localeCompare(target.release.version, 'en', { numeric: true }) < 0 &&
      prior.release.daemon.localeCompare(target.release.daemon, 'en', { numeric: true }) < 0,
    'Require an older reviewed Windows Desktop and daemon baseline');
  }

  let currentStage;
  const stage = value => {
    currentStage = value;
    reportStage(value);
  };
  let canTeardown = true;
  await withinScope(async scope => {
    const seal = await install(scope, first, stage, prior ? 'reviewed Windows baseline' : 'staged Windows Tester');

    // Do not uninstall or remove data after an unresolved sign-in, failed
    // detach or failed shutdown, even if the processes happen to exit.
    canTeardown = false;
    stage('launch the installed Windows Desktop and browser');
    const { app: initialApp, browser: initialBrowser, closeBrowser, reopenBrowser, reopenDesktop } = await openSession({
      binary: scope.executable, root: scope.root, profile: scope.profile,
    });
    const pairing = desktopPairing(initialBrowser, identity, stage, { daemon: first.release.daemon, report, requireObservedDisconnect: true });
    const retained = upgrading ? makeRetention() : undefined;
    const roots = { account: identity.account, profile: scope.profile, daemonData: scope.daemon };
    let app = initialApp, browser = initialBrowser, before, retentionScope;
    let failure;
    async function closeDesktop() {
      const desktop = app;
      app = undefined;
      await desktop?.closeWindow();
    }
    async function disconnect() {
      try {
        if (!browser) {
          browser = await reopenBrowser();
          await browser.navigate(approval);
          await until(() => browser.evaluate((url, user) => location.origin + location.pathname === url &&
            window.Clerk?.loaded && Clerk.frontendApi === 'clerk.lucidity.build' &&
            Clerk.session?.status === 'active' && Clerk.session.user.id === user, approval, identity.user));
        }
      } catch (error) {
        try { await pairing.cleanup(app, before, browser ?? null); }
        catch { report?.('account-cleanup-after-browser-failure', 'failed'); }
        throw error;
      }
      await pairing.cleanup(app, before, browser);
    }
    async function clean(phase, diagnostic, run) {
      stage(phase);
      try { await run(); }
      catch (error) {
        failure ??= { phase, error };
        report?.(diagnostic, 'unverified');
      }
    }
    try {
      await pairing.connect(app);
      stage('verify the paired Windows workbench and daemon');
      const observed = await observe(app, { ...roots, daemon: first.release.daemon, ...(upgrading && { requireIdle: true }) });
      assertPairing(observed, identity.account);
      before = observed;
      stage('verify the paired Windows updater');
      await scope.recordUpdater({ daemon: first.release.daemon, seal });
      if (upgrading) {
        await scope.assertUpdaterRunning();
        stage('prepare Windows app and daemon retention state');
        retentionScope = { ...before, daemon: prior.release.daemon };
        await retained.prepare(app, retentionScope);
        stage('close Windows Desktop before replacement');
        await closeDesktop();
        retentionScope = undefined;
        // Both processes use scratch paths checked by the installer guard.
        stage('close the Windows browser before replacement');
        await closeBrowser();
        browser = undefined;
        await install(scope, target, stage, 'replacement Windows Tester');
        // Desktop and the managed child can advance independently. The per-user
        // task still owns the retained baseline updater and its original leases.
        stage('verify the retained Windows updater after replacement');
        await scope.assertUpdaterRunning();
        stage('reopen the verified upgraded Windows Desktop');
        app = await reopenDesktop();
        stage('verify the upgraded Windows pairing and daemon');
        const after = await observe(app, { ...roots, daemon: target.release.daemon, previous: before, requireIdle: true });
        assertPairing(after, identity.account, before);
        stage('verify retained Windows app and daemon state');
        retentionScope = { ...after, daemon: target.release.daemon };
        await retained.verify(app, retentionScope);
      }
    } catch (error) {
      failure = { phase: currentStage, error };
    }
    if (app && retentionScope) {
      await clean('restore the disposable Windows app and daemon state', 'windows-retention-cleanup',
        () => retained.cleanup(app, retentionScope));
    }
    await clean('disconnect the observed idle Windows computer and sign out', 'windows-account-cleanup', disconnect);
    if (app) await clean('close the Windows Desktop after observation', 'windows-desktop-close', closeDesktop);
    if (browser) await clean('close the Windows browser after observation', 'windows-browser-close', closeBrowser);
    if (failure) {
      stage(failure.phase);
      throw failure.error;
    }
    // Product disconnect clears the relay pairing. The scheduled supervisor
    // still owns the daemon and responds to authenticated local shutdown.
    stage('gracefully stop the verified Windows managed daemon');
    await scope.stopUpdater();
    canTeardown = true;
  }, { report: stage, mayTeardown: () => canTeardown });
}

export async function runWindowsFreshScenario(input, dependencies) {
  assert(input.candidate && input.baseline === undefined, 'Fresh Windows acceptance requires only the staged candidate');
  return runWindowsScenario(input, dependencies);
}

export async function runWindowsReadinessScenario(input, dependencies) {
  assert(input.baseline && input.candidate === undefined, 'Windows readiness requires only the reviewed baseline');
  return runWindowsScenario(input, dependencies);
}

export async function runWindowsUpgradeScenario(input, dependencies) {
  assert(input.baseline && input.candidate, 'Windows upgrade requires the reviewed baseline and staged candidate');
  return runWindowsScenario(input, dependencies);
}

async function openWindowsSession({ binary, root, profile }) {
  const chrome = path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe');
  const chromeProfile = path.join(root, 'browser');
  async function verifyClosed(cleanup) {
    const outcomes = await Promise.allSettled(cleanup.map(close => Promise.resolve().then(close)));
    assert(outcomes.every(result => result.status === 'fulfilled'), 'Could not verify graceful Windows process closure');
  }

  let browserSession;
  async function openBrowser(reopen) {
    const cleanup = [];
    assert(!browserSession, 'Expected the previous Chrome process to be closed');
    try {
      const browser = await page(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
        '--user-data-dir=' + chromeProfile, 'about:blank'], chromeProfile, 'about:blank', cleanup, { reopen, forceClose: false });
      browserSession = { browser, cleanup };
      return browser;
    } catch (error) {
      await verifyClosed(cleanup);
      throw error;
    }
  }
  async function closeBrowser() {
    if (!browserSession) return;
    try { await browserSession.browser.closeBrowser(); }
    finally { await verifyClosed(browserSession.cleanup); }
    browserSession = undefined;
  }
  async function openDesktop(reopen) {
    const appCleanup = [];
    try {
      const desktop = await page(binary, [], profile, 'lucidity-code://app/index.html', appCleanup, { reopen, forceClose: false });
      return { ...desktop, async closeWindow() {
        try { await desktop.closeWindow(); }
        finally { await verifyClosed(appCleanup); }
      } };
    } catch (error) {
      await verifyClosed(appCleanup);
      throw error;
    }
  }
  try {
    const browser = await openBrowser(false);
    const app = await openDesktop(false);
    return { app, browser, closeBrowser, reopenBrowser: () => openBrowser(true), reopenDesktop: () => openDesktop(true) };
  } catch (error) {
    await closeBrowser();
    throw error;
  }
}

// Invoke only with inputs from withNativeAcceptanceInputs.
export function observeWindowsFreshAcceptance(input) {
  return runWindowsFreshScenario(input, { withinScope: withWindowsAcceptanceCleanup, openSession: openWindowsSession });
}

// The caller authenticates the baseline's official staging receipt and the
// reviewed catalog before passing its installer, size and installed seal reader.
export function observeWindowsReadiness(input) {
  return runWindowsReadinessScenario(input, { withinScope: withWindowsAcceptanceCleanup, openSession: openWindowsSession });
}

// Post-activation observations also require the exact staged candidate.
export function observeWindowsUpgradeAcceptance(input) {
  return runWindowsUpgradeScenario(input, { withinScope: withWindowsAcceptanceCleanup, openSession: openWindowsSession });
}
