import assert from 'node:assert/strict';
import { lstat, readFile, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { desktopPairing, desktopRequest, paired } from './rehearsal/flow.mjs';
import { until } from './rehearsal/page.mjs';

const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;

async function localId(root, name, expected) {
  const file = join(root, name);
  const info = await lstat(file);
  assert(info.isFile() && info.size > 0 && info.size <= 128 && await realpath(file) === file,
    'Expected an identity file in the disposable data root');
  const actual = (await readFile(file, 'utf8')).trim();
  assert(uuid.test(actual) && actual === expected, 'Running identity differs from the observed data root');
}

export async function observeManagedDesktop(app, { account, daemon, profile, daemonData, previous, requireIdle = false }, wait = until) {
  const request = desktopRequest(app);
  const view = await wait(async () => {
    const current = await request('connection');
    if (current.auth === 'signed-in') assert(current.account?.id === account, 'Desktop is signed in to a different account');
    return paired(current, account, daemon) && current;
  }, 600_000);
  const local = await request('computerSetupInfo');
  const { id: computer, pairedAt } = view.presence.computer;
  const idle = requireIdle ? local.activeWork === false : !local.activeWork;
  assert(local.verifiedLocal === true && local.computerId === computer && idle,
    'Desktop could not verify the idle local computer');
  const observed = { account, computer, pairedAt, device: view.device?.id };
  if (previous) assert(Object.keys(observed).every(key => observed[key] === previous[key]),
    'Account, device or computer pairing changed during the upgrade');
  assert(await app.evaluate(() => !!document.querySelector('.mode-switcher')), 'Desktop has no signed-in workbench');
  await localId(profile, 'desktop-device-id', observed.device);
  await localId(daemonData, 'computer-id', observed.computer);
  const current = await request('connection');
  assert(paired(current, account, daemon) && current.device?.id === observed.device &&
    current.localComputerId === observed.computer && current.presence.computer.pairedAt === observed.pairedAt,
  'The verified connection changed during the observation');
  return observed;
}

// Compatible with observeNativeInstallation. A baseline is paired only once.
// The upgrade must reopen the original profile and resume the same pairing.
export function desktopAcceptanceObservers({ browser, identity, daemon, baselineDaemon, openDesktop,
  stage, report, wait, retention }) {
  assert(identity?.user && identity?.account && identity?.ticket, 'Require a disposable account and its sign-in ticket');
  let pairing, current, initial, before;

  async function launch(installed, reopen) {
    current = await openDesktop(installed, reopen);
    return current.app;
  }

  async function closeDesktop(saveDrafts = false) {
    if (!current) return;
    await current.close(saveDrafts);
    current = undefined;
  }

  async function signIn(installed, version) {
    initial = installed;
    const app = await launch(installed, false);
    pairing = desktopPairing(browser, identity, stage, { daemon: version, report });
    await pairing.connect(app);
    return observeManagedDesktop(app, { ...installed, account: identity.account, daemon: version }, wait);
  }

  return {
    async baseline(installed) {
      assert(!pairing && baselineDaemon, 'Expected the reviewed baseline daemon');
      before = await signIn(installed, baselineDaemon);
      if (retention) {
        stage('prepare app and daemon retention state');
        await retention.prepare(current.app, { ...before, daemon: baselineDaemon });
      }
      await closeDesktop(Boolean(retention));
      return { profile: ['desktop-device-id'], daemonData: ['computer-id'] };
    },
    async candidate(installed) {
      if (!before) {
        before = await signIn(installed, daemon);
        return;
      }
      assert(['binary', 'profile', 'daemonData', 'home'].every(key => installed[key] === initial[key]),
        'Upgrade must resume the original app path and data roots');
      const app = await launch(installed, true);
      const observed = await observeManagedDesktop(app, { ...installed, account: identity.account, daemon, previous: before }, wait);
      if (retention) {
        stage('verify retained app and daemon state');
        await retention.verify(app, { ...observed, daemon });
      }
    },
    async finish() {
      try {
        if (!pairing) return;
        if (!current) {
          // Installer or relaunch failure can leave the baseline closed. Try
          // the same installed path for cleanup only, without new sign-in.
          try { await launch(initial, true); }
          catch { report?.('cleanup-relaunch', 'failed'); }
        }
        try {
          if (retention && before && current) {
            stage('restore disposable app and daemon state');
            await retention.cleanup(current.app, before);
          }
        } finally {
          await pairing.cleanup(current?.app, before);
        }
      } finally {
        await closeDesktop();
      }
    },
  };
}
