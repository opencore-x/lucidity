import assert from 'node:assert/strict';
import test from 'node:test';
import { pairedLanReadClient, PairedLanReadError, type PairedLanReadIo, type PairedLanReadRequest } from './pairedLanReads.js';

const request = { id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces', command: {
  action: 'history', checkout: true, repoId: 'fixture/main', revision: '1',
} } as const;
const checkout = { repoId: request.command.repoId, revision: request.command.revision, conversationId: 'fixture-history' };
const reply = { kind: 'workspaces', requestId: request.id, snapshot: { workers: [], checkout } };
const worker = { workerId: '01900000-0000-7000-8000-000000000010', repoId: checkout.repoId, title: 'Fixture',
  brief: '', workspaceId: 'fixture-worker', conversationId: 'fixture-worker-history', state: 'ready',
  createdAt: new Date(0).toISOString(), updatedAt: new Date(0).toISOString() };
const workerRequest = { ...request, command: { action: 'history', repoId: worker.repoId, workerId: worker.workerId, revision: '0' } } as const;
const target = { hostname: 'fixture.local', port: 3111 };
const ok = () => ({ status: 200, body: JSON.stringify(reply) });

test('resolution is local and refreshed per read; only unreachable candidates are retried', async () => {
  let address = '192.168.1.8';
  const dialed: string[] = [];
  const client = pairedLanReadClient(target, {
    async resolveLocal(hostname) {
      assert.equal(hostname, target.hostname);
      return ['8.8.8.8', '192.168.1.2', '192.168.1.2', address];
    },
    async post(endpoint, body) {
      assert.equal(endpoint.hostname, target.hostname);
      assert.equal(endpoint.port, target.port);
      assert.deepEqual(JSON.parse(body), request);
      dialed.push(endpoint.address);
      if (endpoint.address === '192.168.1.2') throw new PairedLanReadError('unreachable');
      return ok();
    },
  });
  const { signal } = new AbortController();
  assert.deepEqual(await client.read(request, signal), reply);
  address = '192.168.1.9';
  assert.deepEqual(await client.read(request, signal), reply);
  assert.deepEqual(dialed, ['192.168.1.2', '192.168.1.8', '192.168.1.2', '192.168.1.9']);
});

test('the read adapter distinguishes absence from final responses and rejects stale replies', async () => {
  const { signal } = new AbortController();
  const empty = pairedLanReadClient(target, {
    async resolveLocal() { return []; },
    async post() { assert.fail('No endpoint to dial'); },
  });
  await assert.rejects(empty.read(request, signal), { code: 'unreachable' });
  for (const [response, code] of [
    [{ status: 403, body: '' }, 'denied'],
    [{ status: 302, body: '' }, 'failed'],
    [{ status: 200, body: JSON.stringify({ ...reply, requestId: 'stale' }) }, 'failed'],
  ] as const) {
    let dials = 0;
    const client = pairedLanReadClient(target, {
      async resolveLocal() { return ['127.0.0.1', '127.0.0.2']; },
      async post() { dials++; return response; },
    });
    await assert.rejects(client.read(request, signal), { code });
    assert.equal(dials, 1);
  }
});

test('a write uses the HTTP status and rechecks its grant after lookup', async () => {
  let current = true, calls = 0;
  const client = pairedLanReadClient(target, {
    async resolveLocal() {
      current = false;
      return ['127.0.0.1', '127.0.0.2'];
    },
    async post() { calls++; return { status: 403, body: '' }; },
  });
  const signal = new AbortController().signal;
  await assert.rejects(client.post('message', signal, { canPost: () => current }), { code: 'unreachable' });
  assert.equal(calls, 0);
  assert.deepEqual(await client.post('message', signal), { status: 403, body: '' });
  assert.equal(calls, 1);
});

test('cancellation discards late resolution and late authenticated replies', async () => {
  const cancelled = new Error('Test scope changed');
  for (const phase of ['resolveLocal', 'post'] as const) {
    const controller = new AbortController();
    const io: PairedLanReadIo = {
      async resolveLocal() {
        if (phase === 'resolveLocal') controller.abort(cancelled);
        return ['127.0.0.1'];
      },
      async post() {
        assert.equal(phase, 'post');
        controller.abort(cancelled);
        return ok();
      },
    };
    await assert.rejects(pairedLanReadClient(target, io).read(request, controller.signal), error => error === cancelled);
  }
  assert.throws(() => pairedLanReadClient({ ...target, hostname: 'fixture.example' }, {} as PairedLanReadIo), { code: 'denied' });
});

test('the client withholds wrong or unrelated history scopes without a second dial', async () => {
  const { signal } = new AbortController();
  for (const [input, snapshot] of [
    [request, { workers: [], checkout: { ...checkout, revision: '2' } }],
    [request, { workers: [], checkout: { ...checkout, repoId: 'fixture/other' } }],
    [request, { workers: [] }],
    [request, { workers: [worker], checkout }],
    [request, { workers: [], checkout, openedCheckouts: ['fixture/other'] }],
    [workerRequest, { workers: [worker], checkout }],
    [workerRequest, { workers: [] }],
    [workerRequest, { workers: [{ ...worker, workerId: request.id }] }],
    [workerRequest, { workers: [{ ...worker, repoId: 'fixture/other' }] }],
    [workerRequest, { workers: [{ ...worker, state: 'archived' }] }],
    [workerRequest, { workers: [worker, { ...worker, workerId: request.id }] }],
    [{ ...workerRequest, command: { ...workerRequest.command, revision: '2' } }, { workers: [worker] }],
  ] as const) {
    let dials = 0;
    const client = pairedLanReadClient(target, {
      async resolveLocal() { return ['127.0.0.1', '127.0.0.2']; },
      async post() { dials++; return { status: 200, body: JSON.stringify({ ...reply, snapshot }) }; },
    });
    await assert.rejects(client.read(input, signal), { code: 'failed' });
    assert.equal(dials, 1);
  }
});

test('a valid worker and a revision-bound checkout reply match the serialized read', async () => {
  const { signal } = new AbortController();
  const workerReply = { ...reply, snapshot: { workers: [worker] } };
  const client = pairedLanReadClient(target, {
    async resolveLocal() { return ['127.0.0.1']; },
    async post() { return { status: 200, body: JSON.stringify(workerReply) }; },
  });
  assert.deepEqual(await client.read(workerRequest, signal), workerReply);

  const input = {
    ...request,
    command: { ...request.command, revision: '2' },
    toJSON: () => request,
  } satisfies PairedLanReadRequest & { toJSON(): PairedLanReadRequest };
  const checkoutClient = pairedLanReadClient(target, {
    async resolveLocal() { return ['127.0.0.1']; },
    async post(_endpoint, body) { assert.deepEqual(JSON.parse(body), request); return ok(); },
  });
  assert.deepEqual(await checkoutClient.read(input, signal), reply);
});

test('all unreachable candidates share one dial budget and cancellation stops further dials', async t => {
  let time = 0;
  t.mock.method(performance, 'now', () => time);
  const budgets: number[] = [];
  const controller = new AbortController();
  const cancelled = new Error('Switched computer');
  const client = pairedLanReadClient(target, {
    async resolveLocal() { return ['127.0.0.2', '127.0.0.3', '127.0.0.4']; },
    async post(_endpoint, _body, _signal, timeout) {
      budgets.push(timeout);
      time += budgets.length === 1 ? 10 : timeout;
      if (budgets.length === 4) controller.abort(cancelled);
      throw new PairedLanReadError('unreachable');
    },
  });
  await assert.rejects(client.read(request, controller.signal), { code: 'unreachable' });
  assert.deepEqual(budgets, [266, 395, 395]);
  assert.equal(time, 800);
  await assert.rejects(client.read(request, controller.signal), error => error === cancelled);
  assert.equal(budgets.length, 4);
});

test('a paired LAN discovery read accepts only a bounded answer to the same page', async () => {
  const { signal } = new AbortController();
  const discover = { id: request.id, kind: 'discoverWorkspaces', page: { limit: 1 } } as const;
  const main = { repoId: checkout.repoId, label: 'Main', revision: '1' };
  let body: unknown = { kind: 'workspaceDiscovery', requestId: request.id, workspaces: [main] };
  let dials = 0;
  const client = pairedLanReadClient(target, {
    async resolveLocal() { return ['127.0.0.1', '127.0.0.2']; },
    async post(_endpoint, sent) { dials++; assert.deepEqual(JSON.parse(sent), discover); return { status: 200, body: JSON.stringify(body) }; },
  });
  assert.deepEqual(await client.read(discover, signal), body);
  for (const wrong of [
    { kind: 'workspaceDiscovery', requestId: request.id, workspaces: [main, { ...main, repoId: 'fixture/other' }] },
    { kind: 'workspaceDiscovery', requestId: request.id, workspaces: [{ ...main, path: '/Users/synthetic/repo' }] },
    { kind: 'workspaceDiscovery', requestId: '01900000-0000-7000-8000-000000000098', workspaces: [] },
    reply,
  ]) {
    body = wrong;
    dials = 0;
    await assert.rejects(client.read(discover, signal), { code: 'failed' });
    assert.equal(dials, 1);
  }
});
