import assert from 'node:assert/strict';
import test from 'node:test';
import { GITHUB_CONNECT_REDIRECT } from '@lucidity/shared';
import { GitHubContributionsService } from './githubContributions.js';

const state = 'a'.repeat(43);
const callback = GITHUB_CONNECT_REDIRECT + '?code=fixture-code&state=' + state;
const account = { accountId: 'fixture', credential: 'fixture-token' };
const authorization = new URL('https://github.com/login/oauth/authorize');
authorization.searchParams.set('state', state);
authorization.searchParams.set('redirect_uri', GITHUB_CONNECT_REDIRECT);

function fixture() {
  const calls: string[] = [], opened: string[] = [], changed: { accountId: string; error?: string }[] = [];
  const control = { session: account, next: authorization.href };
  const github = new GitHubContributionsService({
    apiUrl: 'https://fixture.invalid',
    session: () => control.session,
    openBrowser: async url => { opened.push(url); },
    changed: (accountId, error) => changed.push({ accountId, error }),
    fetch: async (input, init) => {
      const url = new URL(String(input));
      assert.equal(url.origin, 'https://fixture.invalid');
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer fixture-token');
      assert.equal(init?.redirect, 'error');
      calls.push(url.pathname + url.search);
      switch (url.pathname) {
        case '/api/github/connect/start':
          return Response.json({ authorizationUrl: control.next, redirectUrl: GITHUB_CONNECT_REDIRECT });
        case '/api/github/connect/complete':
          assert.deepEqual(JSON.parse(String(init?.body)), { code: 'fixture-code', state });
          return Response.json({ id: 'github-fixture', login: 'fixture', source: 'github' });
        case '/api/github/connection':
          return Response.json({ available: true, connection: null });
        case '/api/github/contributions':
          return Response.json({ status: 'refreshing', snapshot: null, retryAt: 42 });
        default: throw Error('Unexpected endpoint');
      }
    },
  });
  return { github, calls, opened, changed, control };
}

test('GitHub browser handoff consumes only the matching callback once', async () => {
  const f = fixture();
  await f.github.connect(account.accountId);
  assert.deepEqual(f.opened, [authorization.href]);
  await f.github.finishCallback(callback.replace(state, 'b'.repeat(43)));
  await f.github.finishCallback(callback.replace('github-connect', 'another-route'));
  await Promise.all([f.github.finishCallback(callback), f.github.finishCallback(callback)]);
  assert.deepEqual(f.calls, ['/api/github/connect/start', '/api/github/connect/complete']);
  assert.deepEqual(f.changed, [{ accountId: account.accountId, error: undefined }]);
});

test('account changes and invalid authorization URLs cannot complete a connection', async () => {
  const f = fixture();
  await f.github.connect(account.accountId);
  f.control.session = { ...account, credential: 'new-token' };
  await f.github.finishCallback(callback);
  assert.deepEqual(f.calls, ['/api/github/connect/start']);
  assert.deepEqual(f.changed, []);

  f.control.session = account;
  f.control.next = 'https://fixture.invalid/login/oauth/authorize';
  await assert.rejects(f.github.connect(account.accountId), /sign-in link was invalid/);
  assert.equal(f.opened.length, 1);
});

test('contributions use the account session and the existing refresh endpoint', async () => {
  const f = fixture();
  await assert.rejects(async () => f.github.connection('other'), /account changed/);
  assert.deepEqual(await f.github.connection(account.accountId), { available: true, connection: null });
  assert.equal((await f.github.contributions(account.accountId, true)).retryAt, 42);
  assert.deepEqual(f.calls, ['/api/github/connection', '/api/github/contributions?refresh=1']);
});
