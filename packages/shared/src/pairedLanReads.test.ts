import assert from 'node:assert/strict';
import test from 'node:test';
import { pairedLanReadClient, PairedLanReadError, type PairedLanReadIo } from './pairedLanReads.js';

const request = { id: '01900000-0000-7000-8000-000000000099', kind: 'workspaces', command: {
  action: 'history', checkout: true, repoId: 'fixture/main', revision: '1',
} } as const;
const reply = { kind: 'workspaces', requestId: request.id, snapshot: { workers: [] } };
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
