import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { CodexRpc, CodexRpcError } from './codexRpc.js';

function fixture(t: test.TestContext) {
  const dir = mkdtempSync(join(tmpdir(), 'lucidity-rpc-'));
  // Node treats the usual app-server argument as this fixture's script path.
  writeFileSync(join(dir, 'app-server'), `
    require('node:readline').createInterface({ input: process.stdin }).on('line', line => {
      const request = JSON.parse(line);
      if (request.method === 'exit') process.exit(1);
      if (request.method === 'turn/steer') console.log(JSON.stringify({ id: request.id,
        error: { message: 'Private provider error text', code: -32600 } }));
    });
  `);
  const rpc = new CodexRpc(process.execPath, dir);
  t.after(async () => { await rpc.close(); rmSync(dir, { recursive: true, force: true }); });
  return rpc;
}

test('RPC rejections retain the method and numeric provider error code', async t => {
  const rpc = fixture(t);
  await assert.rejects(rpc.request('turn/steer', { input: 'private input' }), error => {
    assert.ok(error instanceof CodexRpcError);
    assert.equal(error.method, 'turn/steer');
    assert.equal(error.failure, 'rejected');
    assert.equal(error.code, -32600);
    assert.equal(error.message, 'Private provider error text');
    return true;
  });
});

test('disconnect reports each pending method independently and rejects subsequent requests', async t => {
  const rpc = fixture(t);
  const outcomes = await Promise.allSettled([rpc.request('waiting', {}), rpc.request('exit', {})]);
  for (const [i, result] of outcomes.entries()) {
    assert.equal(result.status, 'rejected');
    if (result.status !== 'rejected') assert.fail();
    assert.ok(result.reason instanceof CodexRpcError);
    assert.equal(result.reason.failure, 'disconnected');
    assert.equal(result.reason.method, i === 0 ? 'waiting' : 'exit');
  }
  await assert.rejects(rpc.request('turn/steer', {}), { method: 'turn/steer', failure: 'disconnected' });
});

test('RPC timeout has a distinct failure category', async t => {
  const rpc = fixture(t);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const rejected = assert.rejects(rpc.request('waiting', {}), { method: 'waiting', failure: 'timeout' });
  t.mock.timers.tick(60_000);
  await rejected;
  t.mock.timers.reset();
});

test('aborting one RPC request leaves its connection usable', async t => {
  const rpc = fixture(t);
  const controller = new AbortController();
  const pending = rpc.request('waiting', {}, controller.signal);
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(rpc.isConnected, true);
  await assert.rejects(rpc.request('turn/steer', {}), { failure: 'rejected' });
});
