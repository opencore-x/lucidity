import assert from 'node:assert/strict';
import { lstat } from 'node:fs/promises';
import { win32 as path } from 'node:path';
import { observeManagedDesktop } from './native-acceptance-observers.mjs';
import { desktopPairing } from './rehearsal/flow.mjs';
import { page } from './rehearsal/page.mjs';
import { withWindowsAcceptanceCleanup } from './windows-acceptance-cleanup.mjs';

const version = /^(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*)$/;

/** Coordinate one staged fresh install. An incomplete authenticated session
 * leaves the installation intact for inspection. This never produces a receipt. */
export async function runWindowsFreshScenario({ source, candidate, identity, stage = () => {}, report }, {
  withinScope, openSession, stopManagedDaemon, stat = lstat,
  pair = desktopPairing, observe = observeManagedDesktop,
}) {
  assert(typeof openSession === 'function' && typeof stopManagedDaemon === 'function',
    'Verified Windows launch and graceful managed shutdown are required');
  assert(identity?.account && identity?.user && identity?.ticket, 'Require a disposable sign-in account');
  assert.match(source.version, version);
  assert.match(source.daemon, version);
  assert(path.isAbsolute(candidate.path) && path.basename(candidate.path) === candidate.installer.path,
    'Expected the exact staged Windows installer filename');
  assert.match(candidate.installer.path, /^[A-Za-z0-9][A-Za-z0-9._-]{0,155}\.exe$/);
  assert.match(candidate.installer.sha512, /^[A-Za-z0-9+/]{86}==$/);
  assert.match(candidate.daemonSetupSha256, /^[a-f0-9]{64}$/);
  const file = await stat(candidate.path);
  assert(file.isFile() && Number.isSafeInteger(file.size) && file.size > 0 && file.size <= 1024 ** 3,
    'Expected a bounded staged Windows installer');

  let canTeardown = true;
  await withinScope(async scope => {
    stage('install the staged Windows Tester');
    const binary = await scope.install({ directory: path.dirname(candidate.path), installer: {
      name: candidate.installer.path, size: file.size, sha512: candidate.installer.sha512,
    } }, source.version);
    assert.equal(binary, scope.executable, 'Installer returned a different Windows executable');
    const seal = await candidate.verifyInstalled(path.join(scope.app, 'resources'));
    assert.equal(seal, candidate.daemonSetupSha256, 'Installed daemon seal differs from the verified installer');

    // Do not uninstall or remove data after an unresolved sign-in, failed
    // detach or failed shutdown, even if the processes happen to exit.
    canTeardown = false;
    const { app, browser, closeBrowser } = await openSession({ binary, root: scope.root, profile: scope.profile });
    let pairing, observed;
    try {
      pairing = pair(browser, identity, stage, { daemon: source.daemon, report });
      await pairing.connect(app);
      observed = await observe(app, {
        account: identity.account, daemon: source.daemon, profile: scope.profile, daemonData: scope.daemon,
      });
      await scope.recordUpdater({ daemon: source.daemon, seal });
    } finally {
      try {
        stage('disconnect the observed idle Windows computer and sign out');
        await pairing?.cleanup(app, observed);
      } finally {
        try { await app.closeWindow(); }
        finally { await closeBrowser(); }
      }
    }
    stage('gracefully stop the verified Windows managed daemon');
    await stopManagedDaemon({ observed, daemonData: scope.daemon, daemon: source.daemon, seal });
    canTeardown = true;
  }, { report: stage, mayTeardown: () => canTeardown });
}

async function openWindowsSession({ binary, root, profile }) {
  const chrome = path.join(process.env.ProgramFiles, 'Google', 'Chrome', 'Application', 'chrome.exe');
  const chromeProfile = path.join(root, 'browser');
  const browserCleanup = [], appCleanup = [];
  async function verifyClosed(cleanup) {
    const outcomes = await Promise.allSettled(cleanup.map(close => Promise.resolve().then(close)));
    assert(outcomes.every(result => result.status === 'fulfilled'), 'Could not verify graceful Windows process closure');
  }

  let browser;
  async function closeBrowser() {
    try { await browser?.closeBrowser(); }
    finally { await verifyClosed(browserCleanup); }
  }
  try {
    browser = await page(chrome, ['--headless=new', '--no-first-run', '--no-default-browser-check',
      '--user-data-dir=' + chromeProfile, 'about:blank'], chromeProfile, 'about:blank', browserCleanup, { forceClose: false });
    const desktop = await page(binary, [], profile, 'lucidity-code://app/index.html', appCleanup, { forceClose: false });
    const app = { ...desktop, async closeWindow() {
      try { await desktop.closeWindow(); }
      finally { await verifyClosed(appCleanup); }
    } };
    return { app, browser, closeBrowser };
  } catch (error) {
    try { await verifyClosed(appCleanup); }
    finally { await closeBrowser(); }
    throw error;
  }
}

// Invoke only with inputs from withNativeAcceptanceInputs. A trusted stop
// driver for the installed supervisor is required before any install or launch.
export function observeWindowsFreshAcceptance(input, { stopManagedDaemon } = {}) {
  return runWindowsFreshScenario(input, {
    withinScope: withWindowsAcceptanceCleanup, openSession: openWindowsSession, stopManagedDaemon,
  });
}
