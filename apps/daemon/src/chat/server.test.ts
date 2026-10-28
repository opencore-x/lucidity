import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AddressInfo } from 'node:net';
import type { AgentExecutor } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import { LaneQueue } from '../queue.js';
import { WorkAdmission } from '../updates/admission.js';
import { createChatServer } from './server.js';

function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
}

async function fixture(t: TestContext, runStream: AgentExecutor['runStream']) {
  const directory = mkdtempSync(join(tmpdir(), 'lucidity-chat-drain-'));
  const admission = new WorkAdmission(), queue = new LaneQueue();
  const server = createChatServer({
    admission, queue, token: 'test-token',
    config: { vaultPath: directory } as DaemonConfig,
    executor: { name: 'fixture', run: async () => { throw new Error('Unexpected inference'); }, runStream },
  });
  t.after(async () => {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    rmSync(directory, { recursive: true, force: true });
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/chat`;
  return { admission, queue, send: () => fetch(url, {
    method: 'POST', headers: { Authorization: 'Bearer test-token', 'Content-Type': 'application/json' },
    body: JSON.stringify({ message: 'continue', sessionId: 'fixture-session' }),
  }) };
}

test('local chat rejects new requests while an update drains an active stream', async (t) => {
  const started = deferred(), finish = deferred();
  let calls = 0;
  const f = await fixture(t, async function* () {
    calls++; started.resolve(); await finish.promise;
    yield { type: 'done', text: 'finished' };
  });
  assert.equal((await f.send()).status, 503);
  f.admission.resume();
  const response = await f.send();
  await started.promise;
  let drained = false;
  const drain = f.admission.pause().then(() => { drained = true; });
  assert.equal((await f.send()).status, 503);
  assert.equal(drained, false);
  finish.resolve();
  assert.match(await response.text(), /"type":"done"/);
  await drain;
  assert.equal(calls, 1);
});

test('local chat waiting for its lane does not start after an update pause', async (t) => {
  let calls = 0;
  const f = await fixture(t, async function* () { calls++; yield { type: 'done', text: 'unexpected' }; });
  f.admission.resume();
  const finish = deferred();
  const occupied = f.queue.run('fixture-session', () => finish.promise);
  const response = await f.send();
  await f.admission.pause();
  finish.resolve();
  await occupied;
  assert.match(await response.text(), /new work is paused/);
  assert.equal(calls, 0);
});
