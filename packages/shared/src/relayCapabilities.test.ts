import test from 'node:test';
import assert from 'node:assert/strict';
import { ComputerPresenceSchema } from './computer.js';
import { HarnessRequestSchema, HarnessResponseSchema } from './schemas/harness.js';
import {
  describeRelayCapabilities, relayAcceptsKind, relayHandlesTokens, relayKeepsProviderAction,
} from './relayCapabilities.js';

test('the relay describes what its own schemas accept', () => {
  const relay = describeRelayCapabilities();
  assert.ok(relay.kinds.includes('provider-accounts') && relay.kinds.includes('code') && relay.kinds.includes('pull'));
  assert.equal(new Set(relay.kinds).size, relay.kinds.length);
  assert.deepEqual(relay.providerAccounts.saveToken, ['accountId', 'token', 'createdAt']);
  assert.ok(relay.providerAccounts.login!.includes('method'));
  assert.deepEqual(relay.providerAccounts.loginCli, ['provider', 'accountId']);
  assert.deepEqual(relay.providerAccounts.list, ['inspectCurrent', 'workspaces']);
  assert.equal(relayHandlesTokens(relay), true);
  assert.ok(relay.configFields?.includes('modelLoadouts'));
});

test('account lists carry bounded workspace scopes and only public routing decisions', () => {
  const id = '0190bd5e-6c3f-7abc-8def-000000000001';
  const scope = { repoId: 'repo', workerId: id };
  const request = { id, kind: 'provider-accounts', command: { action: 'list', workspaces: [scope] } };
  assert.deepEqual(HarnessRequestSchema.parse(request), { ...request, senderKind: 'human' });
  assert.equal(HarnessRequestSchema.safeParse({ ...request, command: { action: 'list', workspaces: Array(33).fill(scope) } }).success, false);
  const route = { ...scope, revision: '0', state: 'exclusive', accountId: 'current' };
  const response = { requestId: id, kind: 'provider-accounts', accounts: {
    revision: 1, accounts: [], logins: [], routing: { defaults: { claude: 'current', codex: 'current' }, rules: [] },
    workspaceRoutes: [{ ...route, path: 'private', resume: 'private' }],
  } };
  const parsed = HarnessResponseSchema.parse(response);
  assert.ok(parsed.kind === 'provider-accounts');
  assert.deepEqual(parsed.accounts.workspaceRoutes, [route]);
  assert.equal(HarnessResponseSchema.safeParse({ ...response, accounts: { ...response.accounts,
    workspaceRoutes: [{ ...route, accountId: undefined }] } }).success, false);
});

test('exclusive routing has a distinct relay action and cannot target a repository or Claude', () => {
  const relay = describeRelayCapabilities();
  const { routeExclusive, ...older } = relay.providerAccounts;
  assert.deepEqual(routeExclusive, ['revision', 'routing']);
  assert.equal(relayKeepsProviderAction({ ...relay, providerAccounts: older }, 'routeExclusive'), false);
  const request = { id: '0190bd5e-6c3f-7abc-8def-000000000001', kind: 'provider-accounts',
    command: { action: 'routeExclusive', revision: 8, routing: {
      defaults: { codex: 'current', claude: 'current' },
      rules: [{ provider: 'codex', accountId: '11111111-1111-4111-8111-111111111111', scope: 'organization', target: 'github.com/flowbi', exclusive: true }],
    } } };
  assert.deepEqual(HarnessRequestSchema.parse(request), { ...request, senderKind: 'human' });
  for (const change of [{ scope: 'repository' }, { provider: 'claude' }, { exclusive: false }]) {
    const invalid = structuredClone(request);
    Object.assign(invalid.command.routing.rules[0]!, change);
    assert.equal(HarnessRequestSchema.safeParse(invalid).success, false);
  }
});

test('Codex CLI login has a distinct Codex-only action and cannot silently become device sign-in', () => {
  const request = { id: '0190bd5e-6c3f-7abc-8def-000000000001', kind: 'provider-accounts',
    command: { action: 'loginCli', provider: 'codex', accountId: 'current' } };
  const parsed = HarnessRequestSchema.parse(request);
  assert.ok(parsed.kind === 'provider-accounts');
  assert.deepEqual(parsed.command, request.command);
  assert.equal(HarnessRequestSchema.safeParse({ ...request, command: { ...request.command, provider: 'claude' } }).success, false);
  const relay = describeRelayCapabilities();
  const { loginCli: _cli, ...olderActions } = relay.providerAccounts;
  assert.equal(relayKeepsProviderAction({ ...relay, providerAccounts: olderActions }, 'loginCli'), false);
});

test('what is not listed is not accepted, and an unlisted field is dropped without an error', () => {
  // The reason fields are listed too: the relay forwards what it parsed, so an unknown field vanishes.
  const request = { id: '0190bd5e-6c3f-7abc-8def-000000000001', kind: 'provider-accounts',
    command: { action: 'login', provider: 'claude', accountId: 'current', method: 'token', later: 'field' } };
  const parsed = HarnessRequestSchema.parse(request);
  assert.ok(parsed.kind === 'provider-accounts' && parsed.command.action === 'login');
  assert.equal(parsed.command.method, 'token');
  assert.equal('later' in parsed.command, false);
});

test('an older relay is told apart from a current one, and from one that said nothing', () => {
  const current = describeRelayCapabilities();
  const { saveToken: _saveToken, clearToken: _clearToken, ...before } = current.providerAccounts;
  const older = { ...current, providerAccounts: { ...before, login: before.login!.filter((field) => field !== 'method') } };
  assert.equal(relayKeepsProviderAction(older, 'saveToken'), false);
  assert.equal(relayKeepsProviderAction(older, 'login', 'method'), false);
  assert.equal(relayKeepsProviderAction(older, 'login'), true);
  assert.equal(relayHandlesTokens(older), false);
  // A relay with the command but not the field still cannot make a token.
  assert.equal(relayHandlesTokens({ ...current, providerAccounts: { ...current.providerAccounts, login: ['provider', 'accountId'] } }), false);
  assert.equal(relayHandlesTokens(undefined), undefined);
  assert.equal(relayKeepsProviderAction(undefined, 'saveToken'), undefined);
  assert.equal(relayAcceptsKind(undefined, 'code'), undefined);
  assert.equal(relayAcceptsKind(older, 'code'), true);
  assert.equal(relayAcceptsKind(older, 'a-kind-from-the-future'), false);
});

test('presence carries the description, and a missing or unreadable one is just absent', () => {
  const relay = describeRelayCapabilities();
  const base = { type: 'presence', daemonConnected: true };
  assert.deepEqual(ComputerPresenceSchema.parse({ ...base, relay }).relay, relay);
  assert.equal(ComputerPresenceSchema.parse(base).relay, undefined);
  for (const unreadable of ['later', { kinds: 'all' }, { kinds: [], providerAccounts: [] }, null]) {
    const presence = ComputerPresenceSchema.safeParse({ ...base, relay: unreadable });
    assert.ok(presence.success, 'a relay field this build cannot read must not break presence');
    assert.equal(presence.data.relay, undefined);
    assert.equal(presence.data.daemonConnected, true);
  }
});
