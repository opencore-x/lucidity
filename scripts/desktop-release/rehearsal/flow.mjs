import assert from 'node:assert/strict';
import { until } from './page.mjs';

export const approval = 'https://lucidity.build/connect-computer';

export function credentials(env, now = Date.now() / 1000) {
  const { EXPECTED_CLERK_USER: user, EXPECTED_ACCOUNT: account, CLERK_TICKET: input } = env;
  assert.match(user, /^user_[A-Za-z0-9]+$/);
  assert.match(account, /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/);
  // The protected operator input carries the Backend API issuance time and
  // requested lifetime. Clerk verifies the ticket and enforces its expiry.
  assert(typeof input === 'string' && input.length <= 16 * 1024);
  const { ticket, userId, issuedAt, expiresAt } = JSON.parse(input);
  assert(typeof ticket === 'string' && /^[\w-]+\.[\w-]+\.[\w-]+$/.test(ticket) && userId === user);
  assert(Number.isSafeInteger(issuedAt) && Number.isSafeInteger(expiresAt) &&
    issuedAt <= now && now < expiresAt && expiresAt - issuedAt <= 600);
  return { user, account, ticket, expiresAt };
}

function requireLiveTicket(identity, stage) {
  const remaining = identity.expiresAt - Date.now() / 1000;
  if (!Number.isSafeInteger(identity.expiresAt) || remaining <= 0) {
    stage('ticket expired before redemption, check cleanup and issue a fresh ticket');
    throw Error('Expired sign-in ticket');
  }
  return Math.floor(remaining);
}

export function requestLink(code) {
  assert(typeof code === 'string' && /^[A-F0-9]{24}$/.test(code));
  return approval + '#code=' + code + '&from=desktop';
}

export function paired(view, account, daemon = '0.19.0') {
  return registrationStatus(view, account, daemon) === 'ready';
}

function registrationStatus(view, account, daemon) {
  const host = view.presence?.computer, runtime = view.presence?.runtime;
  if (view.auth !== 'signed-in') return 'signed-out';
  if (view.account?.id !== account) return 'account-mismatch';
  if (view.connected !== true) return 'desktop-offline';
  if (!host?.id) return 'computer-missing';
  if (!view.localComputerId) return 'local-computer-missing';
  if (host.id !== view.localComputerId) return 'local-computer-mismatch';
  if (!host.pairedAt) return 'pairing-unconfirmed';
  if (view.presence.daemonConnected !== true) return 'daemon-offline';
  if (!runtime) return 'runtime-missing';
  if (runtime.managedUpdates !== 1) return 'runtime-unmanaged';
  if (runtime.appVersion !== daemon) return 'runtime-version-mismatch';
  if (view.workReady === true) return 'ready';
  if (view.compatibility === 'checking') return 'compatibility-checking';
  if (view.compatibility === 'updating') return 'compatibility-updating';
  if (view.compatibility === 'blocked') return 'compatibility-blocked';
  return 'work-not-ready';
}

// The pinned 0.7.0 API returns display text, so only exact known messages yield a code.
const setupReasons = new Map([
  ['Lucidity couldn’t prepare the local installer. Try again. If this keeps happening, check for a Lucidity Build update.', 'installer-preparation-failed'],
  ['Couldn’t finish local pairing. Check file permissions and try again.', 'pairing-save-failed'],
  ['Couldn’t read this computer’s local settings. Check file permissions and try again.', 'local-settings-unreadable'],
  ['Lucidity couldn’t start its background service. Try again.', 'background-start-failed'],
  ['This computer has not connected yet. Its pairing is saved. Try again to start the background service.', 'background-registration-timeout'],
  ['The background service connected but didn’t finish starting. Try again to restart it.', 'background-runtime-unready'],
]);

async function reportSetupStatus(request, report) {
  const computer = await request('computerSetupInfo').catch(() => null);
  const computerStatuses = ['idle', 'preparing', 'checking', 'failed', 'connected', 'disconnected', 'changed'];
  report('computer-setup', computerStatuses.includes(computer?.status) ? computer.status : 'unknown');
  report('computer-setup-reason', setupReasons.get(computer?.message) ?? 'unknown');
  const verified = computer?.verifiedLocal;
  report('saved-local-identity', typeof verified === 'boolean' ? (verified ? 'verified' : 'unverified') : 'unknown');

  const daemon = await request('daemonSetupState').catch(() => null);
  let status = 'unknown';
  if (daemon?.available === false) status = 'unavailable';
  else if (daemon?.available === true && typeof daemon.running === 'boolean') status = daemon.running ? 'running' : 'idle';
  report('daemon-setup', status);
}

// These functions execute in the isolated browser tab. A change of origin,
// session or displayed code must prevent approval.
export async function redeem(ticket, url) {
  if (location.origin + location.pathname !== url || !window.Clerk?.loaded || Clerk.session ||
      Clerk.frontendApi !== 'clerk.lucidity.build') return false;
  const result = await Clerk.client.signIn.create({ strategy: 'ticket', ticket });
  if (result.status !== 'complete' || !result.createdSessionId) return false;
  await Clerk.setActive({ session: result.createdSessionId });
  return true;
}

export async function emptyAccount(user, url, account) {
  if (location.origin + location.pathname !== url || Clerk.session?.status !== 'active' ||
      Clerk.session.user.id !== user) return false;
  const token = await Clerk.session.getToken();
  if (!token) return false;
  const options = {
    credentials: 'omit', redirect: 'error', headers: { Authorization: 'Bearer ' + token },
  };
  const profile = await fetch('/api/users/me', options);
  if (!profile.ok || (await profile.json()).id !== account) return false;
  const response = await fetch('/api/auth/computers', options);
  if (!response.ok) return false;
  const computers = await response.json();
  return Array.isArray(computers) && computers.length === 0;
}

export function approve(user, code, url) {
  const cards = document.querySelectorAll('.card .code');
  const button = document.querySelector('#approve:not(:disabled)');
  if (location.origin + location.pathname !== url || Clerk.session?.status !== 'active' ||
      Clerk.session.user.id !== user || !button || cards.length !== 1 ||
      cards[0].textContent.replace(/\s/g, '') !== code) return false;
  button.click();
  return true;
}

export const desktopRequest = app => (method, input) => app.evaluate((method, input) =>
  window.lucidityCode.request(method, input), method, input);

async function connect(app, browser, identity, stage, { report, registrationTimeoutMs, daemon, markSignIn, markSetup }) {
  const request = desktopRequest(app);
  const connection = () => request('connection');
  const click = (selector, label) => app.evaluate((selector, label) => {
    const button = document.querySelector(selector);
    if (!button || button.disabled || button.textContent.trim() !== label) return false;
    button.click();
    return true;
  }, selector, label);
  stage('signed-out Desktop');
  await until(() => app.evaluate(() => !!document.querySelector('.sign-in-screen button.primary-button')));
  assert.equal((await connection()).auth, 'signed-out');

  let code;
  if (identity) {
    requireLiveTicket(identity, stage);
    stage('Desktop sign-in request');
    markSignIn();
    assert(await click('.sign-in-screen button.primary-button', 'Sign in'));
    code = await until(async () => (await connection()).approvalCode);
    await until(() => app.evaluate(code =>
      document.querySelector('.sign-in-screen')?.textContent.includes('Request ' + code), code));
  }
  stage('isolated Chrome approval page');
  await browser.navigate(identity ? requestLink(code) : approval);
  await until(() => browser.evaluate(url => location.origin + location.pathname === url &&
    window.Clerk?.loaded && Clerk.frontendApi === 'clerk.lucidity.build' && !Clerk.session &&
    typeof Clerk.client?.signIn?.create === 'function' && !!document.querySelector('#sign-in button'), approval).catch(() => false));
  if (!identity) return;

  const { ticket, user, account } = identity;
  const remaining = requireLiveTicket(identity, stage);
  stage('single-use Clerk sign-in');
  report('ticket-seconds-remaining', remaining);
  assert(await browser.evaluate(redeem, ticket, approval));
  await until(() => browser.evaluate(() => !!document.querySelector('#approve')));
  stage('account and approval code');
  assert(await browser.evaluate(emptyAccount, user, approval, account));
  assert.equal((await connection()).approvalCode, code);
  assert(await browser.evaluate(approve, user, code, approval));
  stage('signed-in Desktop and unpaired account');
  const view = await until(async () => {
    const current = await connection();
    return current.auth === 'signed-in' && current.connected && current.presence && current;
  });
  assert.equal(view.account.id, account);
  assert.equal(view.presence.computer, null);
  stage('Use this computer');
  markSetup();
  await until(() => click('.onboarding-actions button.primary-button', 'Use this computer'));
  stage('local managed daemon registration');
  let status;
  let daemonConnection;
  try {
    // Include archive extraction and the installer handoff in the wait.
    await until(async () => {
      status = 'connection-read-failed';
      daemonConnection = 'unknown';
      const current = await connection();
      const connected = current.presence?.daemonConnected;
      if (typeof connected === 'boolean') daemonConnection = connected ? 'online' : 'offline';
      status = registrationStatus(current, account, daemon);
      return status === 'ready';
    }, registrationTimeoutMs);
  } catch (error) {
    report('registration', status);
    report('daemon-connection', daemonConnection);
    await reportSetupStatus(request, report);
    throw error;
  }
  stage('local workbench verification');
  await until(() => app.evaluate(() => !!document.querySelector('.mode-switcher')));
  assert.equal((await request('computerSetupInfo')).verifiedLocal, true);
}

export function desktopPairing(browser, identity, stage, {
  report = () => {}, registrationTimeoutMs = 600_000, daemon = '0.19.0', requireObservedDisconnect = false,
} = {}) {
  let startedSignIn = false;
  let attemptedSetup = false;
  return {
    connect: app => connect(app, browser, identity, stage, {
      report, registrationTimeoutMs, daemon, markSignIn: () => { startedSignIn = true; },
      markSetup: () => { attemptedSetup = true; },
    }),
    cleanup: (app, observed, cleanupBrowser = browser) => startedSignIn
      ? cleanupAccount(app && desktopRequest(app), cleanupBrowser, identity, attemptedSetup, observed, requireObservedDisconnect) : undefined,
  };
}

export async function run(app, browser, identity, stage, options = {}) {
  const pairing = desktopPairing(browser, identity, stage, options);
  let failed = false;
  try {
    await pairing.connect(app);
    if (identity) stage('disconnect and revoke');
  } catch (error) {
    failed = true;
    throw error;
  } finally {
    if (identity) {
      try {
        await pairing.cleanup(app);
        options.report?.('account-cleanup', 'verified');
      } catch (error) {
        options.report?.('account-cleanup', 'failed');
        if (!failed) throw error;
      }
    }
  }
}

async function cleanupAccount(request, browser, { user, account }, attemptedSetup, observed, requireObservedDisconnect) {
  let view;
  const strict = requireObservedDisconnect && Boolean(observed);
  try {
    if (attemptedSetup && request) {
      view = await request('connection');
      if (observed) assert(view.device?.id === observed.device, 'Cleanup device differs from the observed profile');
      const host = view.presence?.computer;
      if (strict) {
        assert(view.auth === 'signed-in' && view.account?.id === account && host,
          'Expected the observed signed-in computer before disconnect');
      }
      if (host) {
        const info = await request('computerSetupInfo');
        const idle = strict ? info.verifiedLocal === true && info.activeWork === false : info.verifiedLocal && !info.activeWork;
        assert(view.account?.id === account && idle &&
          info.computerId === host.id && host.pairedAt, 'Cleanup requires the exact idle local computer');
        if (observed) assert(host.id === observed.computer && host.pairedAt === observed.pairedAt,
          'Cleanup computer differs from the observed pairing');
        const result = await request('disconnectComputer', {
          expectedComputerId: host.id, expectedPairedAt: host.pairedAt,
        });
        assert.equal(result.status, 'disconnected');
      }
    }
  } finally {
    try {
      assert(request && (!attemptedSetup || view) && (!view || view.auth !== 'signed-in' || view.account?.id === account),
        'Refuse to revoke an unverified account');
      if (observed) assert(view?.device?.id === observed.device, 'Refuse to revoke a different Desktop profile');
      if (strict) {
        const current = await request('connection');
        assert(current.auth === 'signed-in' && current.account?.id === account && current.device?.id === observed.device,
          'The observed Desktop session changed before sign-out');
      }
      assert.equal((await request('signOut')).auth, 'signed-out');
      assert(browser && await browser.evaluate(emptyAccount, user, approval, account), 'Could not verify the disposable account is unpaired');
    } finally {
      if (browser) {
        await browser.evaluate((url, expectedUser) => {
          if (location.origin + location.pathname !== url || !window.Clerk?.session) return false;
          if (Clerk.session.user.id !== expectedUser) return false;
          void Clerk.signOut({ redirectUrl: url });
          return true;
        }, approval, user);
        await until(() => browser.evaluate(url => location.origin + location.pathname === url &&
          window.Clerk?.loaded && !Clerk.session, approval).catch(() => false));
      }
    }
  }
}
