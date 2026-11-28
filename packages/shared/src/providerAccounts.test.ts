import test from 'node:test';
import assert from 'node:assert/strict';
import { assignProviderAccount, type ProviderAccountsView } from './providerAccounts.js';

test('editing an organization assignment is atomic and preserves other scopes and providers', () => {
  const view: ProviderAccountsView = { revision: 12, accounts: [], logins: [], routing: { defaults: { claude: 'current', codex: 'current' }, rules: [
    { scope: 'organization', target: 'github.com/flowbi', provider: 'codex', accountId: 'current' },
    { scope: 'organization', target: 'github.com/flowbi', provider: 'claude', accountId: 'current' },
    { scope: 'repository', target: 'github.com/flowbi/app', provider: 'codex', accountId: 'current' },
  ] } };
  const accountId = '11111111-1111-4111-8111-111111111111';
  const command = assignProviderAccount(view, { scope: 'organization', target: 'https://github.com/Flowbi/', provider: 'codex', accountId });
  assert.equal(command.action, 'route');
  if (command.action !== 'route') return;
  assert.equal(command.revision, 12);
  assert.equal(command.routing.rules.length, 3);
  assert.equal(command.routing.rules.at(-1)?.accountId, accountId);
  assert.deepEqual(command.routing.rules.slice(0, 2), view.routing.rules.slice(1));
  assert.equal(view.routing.rules[0]?.accountId, 'current', 'the caller’s draft stays unchanged');
});
