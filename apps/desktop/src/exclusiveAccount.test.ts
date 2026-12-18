import assert from 'node:assert/strict';
import test from 'node:test';
import type { ProviderAccount, ProviderAccountsView } from '@lucidity/shared';
import { accountLocks, exclusiveAccount } from './exclusiveAccount.js';

const origin = 'https://github.com/Example/team-tool';
const rule = { provider: 'codex', accountId: 'current', scope: 'organization', target: 'github.com/example', exclusive: true } as const;
function view(status: ProviderAccount['status'] = 'signed-in'): ProviderAccountsView & { exclusiveSupported?: true } {
  return { revision: 1, exclusiveSupported: true, logins: [],
    routing: { defaults: { claude: 'current', codex: '01900000-0000-7000-8000-000000000001' }, rules: [rule] },
    accounts: [
      { id: 'current', provider: 'claude', label: 'Other', source: 'current', status: 'signed-in' },
      { id: 'current', provider: 'codex', label: 'Research', source: 'current', status, identity: 'private' },
    ] };
}

test('only an exact origin host and owner match, across existing and future repositories', () => {
  const locks = accountLocks(view());
  for (const url of [origin, 'https://github.com/example/future.git']) {
    assert.deepEqual(exclusiveAccount(locks, url), { id: 'current', label: 'Research', state: 'ready' });
  }
  for (const url of ['https://github.com/example-extra/team-tool', 'https://other.test/example/team-tool'])
    assert.equal(exclusiveAccount(locks, url), undefined);
  for (const url of [undefined, 'example/team-tool', 'https://github.com/../x', 'https://github.com@example.com/example/x'])
    assert.deepEqual(exclusiveAccount(locks, url), { state: 'repository-unknown' });
});

test('missing, pending, unknown and signed-out Codex accounts never use the same-ID Claude account', () => {
  const state = (data: ReturnType<typeof view>) => exclusiveAccount(accountLocks(data), origin)?.state;
  assert.equal(state(view('unknown')), 'unverified');
  assert.equal(state(view('sign-in-needed')), 'signed-out');
  const data = view();
  data.logins.push({ ...rule, id: 'pending', state: 'waiting', message: '', expiresAt: 1 });
  assert.equal(state(data), 'unverified');
  data.logins = []; data.accounts.pop();
  assert.equal(state(data), 'unverified');
  data.routing.rules.push(rule);
  assert.equal(state(data), 'unavailable');
});

test('legacy routing stays unlocked, but an unsupported lock cannot enable sending', () => {
  const data = view();
  delete data.exclusiveSupported;
  assert.equal(accountLocks(data), 'unavailable');
  data.routing.rules = [{ provider: 'codex', accountId: 'current', scope: 'organization', target: rule.target }];
  assert.equal(exclusiveAccount(accountLocks(data)), undefined);
});
