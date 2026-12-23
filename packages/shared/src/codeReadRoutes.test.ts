import assert from 'node:assert/strict';
import test from 'node:test';
import { CodeReadRoutes, type CodeReadRequest, type CodeReadResult, type VerifiedReadSession } from './codeReadRoutes.js';

const scope = { accountId: 'account', computerId: 'host', deviceId: 'device', protocol: 1 };
const request: CodeReadRequest = {
  id: '01900000-0000-7000-8000-000000000004', kind: 'workspaces',
  command: { action: 'history', checkout: true, repoId: 'repo', revision: '1' },
};
const ready: CodeReadResult = { state: 'ready', value: { kind: 'workspaces', requestId: request.id, snapshot: { workers: [] } } };
const unavailable = { state: 'unavailable' } as const;

test('keeps relay reads during a pending upgrade, coalesces probes and promotes by verified priority', async () => {
  const routes = new CodeReadRoutes(() => 100);
  routes.bind(scope);
  const reads: string[] = [];
  const relay = { pair: () => scope, read: async () => { reads.push('relay'); return ready; } };
  let verify!: (result: CodeReadResult<VerifiedReadSession>) => void;
  const verifying = new Promise<CodeReadResult<VerifiedReadSession>>(resolve => { verify = resolve; });
  const lan = routes.probe('lan', () => verifying);
  assert.equal(routes.probe('lan', async () => assert.fail('duplicate probe')), lan);
  assert.equal((await routes.read(request, relay)).state, 'ready');
  verify({ state: 'ready', value: { scope, expiresAt: 200, read: async () => { reads.push('lan'); return ready; } } });
  await lan;
  await routes.read(request, relay);
  await routes.probe('same-host', async () => ({ state: 'ready', value: {
    scope, expiresAt: 200, read: async () => { reads.push('same-host'); return unavailable; },
  } }));
  await routes.read(request, relay);
  assert.deepEqual(reads, ['relay', 'lan', 'same-host', 'lan']);
});

test('refuses a denial, invalid session, mutation, expired lease or late response without relay fallback', async () => {
  let now = 100;
  const routes = new CodeReadRoutes(() => now);
  routes.bind(scope);
  const relay = { pair: () => scope, read: async () => assert.fail('must not fall back') };
  const denied = { state: 'denied', reason: 'Lease does not cover this workspace.' } as const;
  const install = (read: VerifiedReadSession['read'], verifiedScope = scope) => routes.probe('same-host', async () =>
    ({ state: 'ready', value: { scope: verifiedScope, expiresAt: now + 10, read } }));
  await install(async () => denied);
  assert.deepEqual(await routes.read(request, relay), denied);
  await install(async () => ({ state: 'ready', value: { ...ready.value, requestId: 'other' } }));
  assert.equal((await routes.read(request, relay)).state, 'denied');
  assert.equal((await routes.read({ ...request, command: { ...request.command, open: true } } as unknown as CodeReadRequest, relay)).state, 'denied');
  await install(async () => ready, { ...scope, deviceId: 'other' });
  assert.equal((await routes.read(request, relay)).state, 'denied');
  await install(async () => ready);
  now += 10;
  assert.equal((await routes.read(request, relay)).state, 'denied');

  let finish!: (result: CodeReadResult) => void;
  await install(() => new Promise(resolve => { finish = resolve; }));
  const pending = routes.read(request, relay);
  routes.bind();
  finish(ready);
  assert.equal((await pending).state, 'denied');
  assert.equal((await routes.read(request, relay)).state, 'denied');
  routes.bind(scope);
  const stale = install(async () => ready);
  routes.observePair(scope.computerId, 2);
  assert.equal((await stale).state, 'denied');
});

test('relay fallback needs a matching live pair before and after the read', async () => {
  const routes = new CodeReadRoutes(() => 100);
  let pair: { computerId?: string; protocol?: number } | undefined = { ...scope, computerId: 'different' };
  routes.bind(scope);
  const relay = { pair: () => pair, read: async () => assert.fail('must not dispatch on this pair') };
  assert.equal((await routes.read(request, relay)).state, 'denied');
  pair = { ...scope, protocol: 2 };
  assert.equal((await routes.read(request, relay)).state, 'denied');
  pair = { computerId: scope.computerId };
  assert.equal((await routes.read(request, relay)).state, 'unavailable');
  pair = scope;
  assert.equal((await routes.read(request, { ...relay, read: async () => {
    pair = { ...scope, computerId: 'different' };
    return ready;
  } })).state, 'denied');
  pair = undefined;
  await routes.probe('same-host', async () => ({ state: 'ready', value: { scope, expiresAt: 200, read: async () => ready } }));
  assert.deepEqual(await routes.read(request, relay), ready);
});
