import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test, { type TestContext } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { CODE_OUTPUT_FRAME_BYTES, CODE_OUTPUT_PAGE_SIZE, type CodeOutputScope, type CodeOutputSession } from '@lucidity/shared/code-output';
import { RuntimeStore } from './runtimeStore.js';
import { scopedCodeOutput } from './scopedCodeOutput.js';

function fixture(t: TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-code-output-'));
  const path = join(root, 'runtime.sqlite');
  let store = new RuntimeStore(path);
  t.after(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const scope: CodeOutputScope = {
    accountId: 'test-account', deviceId: 'test-device', computerId: 'test-computer', generation: '1',
    repoId: 'fixture/app', workspace: { kind: 'main' }, revision: 'main-r2', requestId: uuidv7(),
  };
  store.accept({ id: scope.requestId, senderKind: 'human', kind: 'code', repoId: scope.repoId,
    expectedConversationRevision: scope.revision, mode: 'in-place', prompt: 'Private prompt' });
  const lifetime = new AbortController();
  const link = new AbortController();
  let revision: string | undefined = scope.revision;
  let session: CodeOutputSession | undefined = { permission: 'code-output', scope, expiresAt: Date.now() + 60_000, signal: lifetime.signal };
  const route = { disconnected: link.signal, session: () => session };
  const read = (enabled = true) => scopedCodeOutput({ enabled, store, revision: () => revision });
  return {
    scope, route, read, lifetime, link, get store() { return store; },
    reopen() { store.close(); store = new RuntimeStore(path); },
    setRevision(next?: string) { revision = next; },
    setSession(next?: CodeOutputSession) { session = next; },
  };
}

test('Code output pages require the exact verified generation, accepted turn and current revision', async t => {
  const f = fixture(t);
  const pull = { scope: f.scope, sinceSeq: 0 };
  assert.equal((await f.read(false)(pull, f.route)).state, 'unavailable');
  const read = f.read();
  for (const patch of [
    { accountId: 'other' }, { deviceId: 'new-device' }, { computerId: 'other' }, { generation: '2' },
    { repoId: 'other/repo' }, { workspace: { kind: 'worker', workerId: uuidv7() } }, { revision: 'main-r3' }, { requestId: uuidv7() },
  ]) assert.equal((await read({ ...pull, scope: { ...f.scope, ...patch } }, f.route)).state, 'denied');
  assert.equal((await read({ ...pull, kind: 'steer' }, f.route)).state, 'denied');
  const verified = f.route.session()!;
  f.setSession({ ...verified, expiresAt: Date.now() - 1 });
  assert.equal((await read(pull, f.route)).state, 'denied');
  f.setSession({ ...verified, scope: { ...f.scope, requestId: uuidv7() } });
  assert.equal((await read({ ...pull, scope: f.route.session()!.scope }, f.route)).state, 'denied');
  f.setSession(verified);
  f.setRevision('main-r3');
  assert.equal((await read(pull, f.route)).state, 'denied');
  const unpinned = { ...f.scope, requestId: uuidv7() };
  f.store.accept({ id: unpinned.requestId, senderKind: 'human', kind: 'code', repoId: f.scope.repoId,
    mode: 'in-place', prompt: 'Pre-revision turn' });
  f.setSession({ ...verified, scope: unpinned });
  f.setRevision(f.scope.revision);
  assert.equal((await read({ ...pull, scope: unpinned }, f.route)).state, 'denied');
});

test('paged output follows SQLite across restart, skips controls and preserves one final receipt', async t => {
  const f = fixture(t);
  const id = f.scope.requestId;
  f.store.append(id, { type: 'approval_request', requestId: id, id: uuidv7(), toolName: 'hidden-approval' });
  for (let n = 0; n < CODE_OUTPUT_PAGE_SIZE + 2; n++)
    f.store.append(id, { type: 'delta', requestId: id, text: String(n) });
  const done = f.store.append(id, { type: 'done', requestId: id, text: 'Final', sessionId: 'hidden-session' });
  f.reopen();
  const read = f.read(), pull = { scope: f.scope, sinceSeq: 0 };
  const first = await read(pull, f.route);
  assert.equal(first.state, 'ready');
  assert.equal(first.frames.length, CODE_OUTPUT_PAGE_SIZE);
  assert.deepEqual(first.frames[1], { seq: 2 });
  const rest = await read({ ...pull, sinceSeq: first.frames.at(-1)!.seq }, f.route);
  assert.equal(rest.state, 'ready');
  assert.equal(rest.terminal, true);
  assert.deepEqual(rest.frames.at(-1), { seq: done.seq, event: { type: 'done', requestId: id, text: 'Final' } });
  assert.doesNotMatch(JSON.stringify([first, rest]), /Private prompt|hidden-approval|hidden-session/);
  assert.deepEqual(await read({ ...pull, sinceSeq: done.seq }, f.route), {
    state: 'ready', scope: f.scope, sinceSeq: done.seq, frames: [], terminal: true,
  });
  assert.equal((await read({ ...pull, sinceSeq: done.seq + 1 }, f.route)).state, 'history-required');
});

test('revocation and disconnect wake pending reads without waiting for provider output', async t => {
  for (const action of ['revoke', 'disconnect', 'replace'] as const) {
    const f = fixture(t);
    const read = f.read();
    const waiting = read({ scope: f.scope, sinceSeq: 1 }, f.route);
    if (action === 'revoke') f.lifetime.abort();
    else if (action === 'disconnect') f.link.abort();
    else {
      const original = f.route.session()!;
      f.setSession({ ...original, scope: { ...f.scope, generation: '2' }, signal: new AbortController().signal });
      f.lifetime.abort();
    }
    assert.equal((await waiting).state, action === 'disconnect' ? 'unavailable' : 'denied');
    assert.equal(f.store.status(f.scope.requestId).maxSeq, 1);
  }
});

test('oversized durable records require history and do not advance the output cursor', async t => {
  const f = fixture(t);
  f.store.append(f.scope.requestId, { type: 'delta', requestId: f.scope.requestId, text: 'x'.repeat(CODE_OUTPUT_FRAME_BYTES) });
  assert.equal((await f.read()({ scope: f.scope, sinceSeq: 1 }, f.route)).state, 'history-required');
});

test('a waiting subscriber wakes on a durable append and receives only its suffix', async t => {
  const f = fixture(t);
  const { requestId } = f.scope;
  const pending = f.read()({ scope: f.scope, sinceSeq: 1 }, f.route);
  f.store.append(requestId, { type: 'delta', requestId, text: 'Committed output' });
  assert.deepEqual(await pending, { state: 'ready', scope: f.scope, sinceSeq: 1, terminal: false,
    frames: [{ seq: 2, event: { type: 'delta', requestId, text: 'Committed output' } }] });
});
