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
  return { user, account, ticket };
}

export function requestLink(code) {
  assert(typeof code === 'string' && /^[A-F0-9]{24}$/.test(code));
  return approval + '#code=' + code + '&from=desktop';
}

export function paired(view, account) {
  const host = view.presence?.computer, runtime = view.presence?.runtime;
  return view.auth === 'signed-in' && view.account?.id === account && view.connected === true &&
    view.workReady === true && view.presence?.daemonConnected === true && !!host?.id &&
    host.id === view.localComputerId && !!host.pairedAt &&
    runtime?.managedUpdates === 1 && runtime.appVersion === '0.19.0';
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

export async function run(app, browser, identity, stage) {
  const request = (method, input) => app.evaluate((method, input) =>
    window.lucidityCode.request(method, input), method, input);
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

  let attemptedSetup = false;
  try {
    let code;
    if (identity) {
      stage('Desktop sign-in request');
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
    stage('single-use Clerk sign-in');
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
    attemptedSetup = true;
    await until(() => click('.onboarding-actions button.primary-button', 'Use this computer'));
    stage('local managed daemon registration');
    await until(async () => paired(await connection(), account), 180_000);
    await until(() => app.evaluate(() => !!document.querySelector('.mode-switcher')));
    assert.equal((await request('computerSetupInfo')).verifiedLocal, true);
    stage('disconnect and revoke');
  } finally {
    if (identity) {
      const { user, account } = identity;
      try {
        if (attemptedSetup) {
          const view = await connection();
          const host = view.presence?.computer;
          if (host) {
            const info = await request('computerSetupInfo');
            assert(view.account?.id === account && info.verifiedLocal && !info.activeWork &&
              info.computerId === host.id && host.pairedAt);
            const result = await request('disconnectComputer', {
              expectedComputerId: host.id, expectedPairedAt: host.pairedAt,
            });
            assert.equal(result.status, 'disconnected');
          }
        }
      } finally {
        try {
          assert.equal((await request('signOut')).auth, 'signed-out');
          assert(await browser.evaluate(emptyAccount, user, approval, account));
        } finally {
          await browser.evaluate(url => {
            if (location.origin + location.pathname !== url || !window.Clerk?.session) return false;
            void Clerk.signOut({ redirectUrl: url });
            return true;
          }, approval);
          await until(() => browser.evaluate(url => location.origin + location.pathname === url &&
            window.Clerk?.loaded && !Clerk.session, approval).catch(() => false));
        }
      }
    }
  }
}
