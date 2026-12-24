import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { RuntimeStore } from '../../apps/daemon/src/runtimeStore.js';
import { scopedCodeOutput } from '../../apps/daemon/src/scopedCodeOutput.js';
import { watchDesktopCodeOutput } from '../../apps/desktop/src/scopedCodeOutput.js';
import { pullMobileCodeOutput } from '../../apps/mobile/lib/scopedCodeOutput.js';
import { watchCodeOutput, type CodeOutputRoute } from '../../packages/shared/src/codeOutputWatch.js';
import type { CodeOutputPull, CodeOutputReply, CodeOutputScope, CodeOutputSession } from '../../packages/shared/src/codeOutput.js';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}
const id = (n: number) => `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;

test('eight accepted worktrees switch from local to LAN to relay output without duplicate finals', { timeout: 15_000 }, async t => {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-code-output-switch-'));
  const store = new RuntimeStore(join(root, 'runtime.sqlite'));
  const auth = new AbortController(), local = new AbortController(), lan = new AbortController(), relay = new AbortController();
  t.after(() => { auth.abort(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const started = new Set<string>();
  const listener = scopedCodeOutput({ enabled: true, store, revision: () => '0' });
  const waitingLocal = deferred<void>(), waitingLan = deferred<void>();
  const lateLocal = new Map<string, ReturnType<typeof deferred<CodeOutputReply>>>();
  const lateLan = new Map<string, ReturnType<typeof deferred<CodeOutputReply>>>();
  const scopeById = new Map<string, CodeOutputScope>();
  const expiresAt = Date.now() + 60_000;

  const turns = Array.from({ length: 8 }, (_, n) => {
    const scope = {
      accountId: 'synthetic-account', deviceId: 'synthetic-device', computerId: 'synthetic-computer', generation: 'paired-1',
      repoId: 'fixture/app', workspace: { kind: 'worker' as const, workerId: id(n + 20) }, revision: '0', requestId: id(n + 1),
    };
    scopeById.set(scope.requestId, scope);
    const accepted = store.accept({ id: scope.requestId, senderKind: 'human', kind: 'code', repoId: scope.repoId,
      workerId: scope.workspace.workerId, mode: 'worktree', prompt: 'Synthetic prompt' });
    assert.equal(accepted.duplicate, false);
    // Fake provider only. No receive path can enter this block or send a new request.
    started.add(scope.requestId);
    store.append(scope.requestId, { type: 'approval_request', requestId: scope.requestId, id: id(n + 40), toolName: 'not-output' });
    store.append(scope.requestId, { type: 'delta', requestId: scope.requestId, text: `first ${n}` });
    return scope;
  });
  const session = (requestId: string): CodeOutputSession => ({
    permission: 'code-output', scope: scopeById.get(requestId)!, expiresAt, signal: auth.signal,
  });
  const read = async (scope: CodeOutputScope, pull: CodeOutputPull, disconnected: AbortSignal) =>
    JSON.parse(JSON.stringify(await listener(JSON.parse(JSON.stringify(pull)), {
      session: () => session(scope.requestId), disconnected,
    }))) as CodeOutputReply;
  const firstOutput: number[] = [], switched: number[] = [];
  const startedAt = performance.now();
  let localLostAt = 0;

  const readers = turns.map((scope, n) => {
    const requestId = scope.requestId;
    function hold(map: typeof lateLocal, wake: typeof waitingLocal) {
      const delayed = deferred<CodeOutputReply>();
      map.set(requestId, delayed);
      if (map.size === turns.length) wake.resolve();
      return delayed.promise;
    }
    const routes: CodeOutputRoute[] = [
      { disconnected: local.signal, pull: request => request.sinceSeq >= 3
        ? hold(lateLocal, waitingLocal) : read(scope, request, local.signal) },
      { disconnected: lan.signal, pull: request => request.sinceSeq >= 4
        ? hold(lateLan, waitingLan) : read(scope, request, lan.signal) },
      { disconnected: relay.signal, pull: request => read(scope, request, relay.signal) },
    ];
    const events: { type: unknown; seq: number; text?: unknown }[] = [];
    const deliver = (type: unknown, seq: number, text?: unknown) => {
      events.push({ type, seq, text });
      if (seq === 3) firstOutput.push(performance.now() - startedAt);
      if (seq === 4) switched.push(performance.now() - localLostAt);
    };
    const opts = { enabled: true, session: session(requestId), sinceSeq: n % 2, routes: () => routes, current: () => true };
    const watch = n % 2
      ? pullMobileCodeOutput(opts, (frame, seq) => deliver(frame.type, seq, 'text' in frame ? frame.text : undefined))
      : watchDesktopCodeOutput(opts, frame => deliver(frame.type, Number(frame.seq), frame.text));
    assert.ok(watch);
    t.after(watch.close);
    const running = watch.resume();
    assert.equal(watch.resume(), running, 'simultaneous observers share one cursor');
    return { watch, running, events };
  });

  const reached = (gate: typeof waitingLocal) => Promise.race([
    gate.promise, ...readers.map(reader => reader.running.then(() => assert.fail('Output stopped before switching'))),
  ]);
  await reached(waitingLocal);
  const append = (type: 'delta' | 'done', text: string) => turns.forEach((scope, n) =>
    store.append(scope.requestId, { type, requestId: scope.requestId, text: text + n }));
  append('delta', 'LAN ');
  const overlapping = await Promise.all(turns.map(scope => read(scope, { scope, sinceSeq: 3 }, lan.signal)));
  localLostAt = performance.now();
  local.abort();
  await reached(waitingLan);
  append('done', 'final ');
  const terminal = await Promise.all(turns.map(scope => read(scope, { scope, sinceSeq: 4 }, relay.signal)));
  lan.abort();
  for (const [n, scope] of turns.entries()) {
    lateLocal.get(scope.requestId)!.resolve(overlapping[n]!);
    lateLan.get(scope.requestId)!.resolve(terminal[n]!);
  }
  for (const [n, reader] of readers.entries()) {
    assert.deepEqual(await reader.running, { state: 'complete', sinceSeq: 5 });
    assert.deepEqual(await reader.watch.resume(), { state: 'complete', sinceSeq: 5 });
    assert.deepEqual(reader.events, [
      ...(n % 2 === 0 ? [{ type: 'accepted', seq: 1, text: undefined }] : []),
      { type: 'delta', seq: 3, text: `first ${n}` },
      { type: 'delta', seq: 4, text: `LAN ${n}` },
      { type: 'done', seq: 5, text: `final ${n}` },
    ]);
    assert.equal(store.status(turns[n]!.requestId).maxSeq, 5);
  }
  assert.equal(started.size, 8);
  assert.equal(firstOutput.length, 8);
  assert.equal(switched.length, 8);
  const timings = (samples: number[]) => samples.sort((a, b) => a - b).at(-1)!.toFixed(2);
  t.diagnostic(`8 turns, in-process read adapters: p95 first saved delta ${timings(firstOutput)} ms, local-to-LAN switch ${timings(switched)} ms`);
});

test('receiver retains the last safe cursor, stops on denial and does not consume malformed pages', async () => {
  const scope: CodeOutputScope = {
    accountId: 'fixture', deviceId: 'client', computerId: 'host', generation: '1',
    repoId: 'fixture/app', workspace: { kind: 'main' }, revision: '1', requestId: id(1),
  };
  const signal = new AbortController().signal;
  const session: CodeOutputSession = { permission: 'code-output', scope, expiresAt: Date.now() + 10_000, signal };
  let mode: 'unavailable' | 'gap' | 'denied' = 'unavailable';
  let fallbackCalls = 0;
  const opts = { session, sinceSeq: 1, current: () => true, deliver: () => assert.fail('Unexpected output'),
    routes: (): CodeOutputRoute[] => [{
      disconnected: signal,
      pull: async ({ sinceSeq }) => {
        assert.equal(sinceSeq, 1);
        return mode === 'gap'
          ? { state: 'ready', scope, sinceSeq, frames: [{ seq: 3 }], terminal: false }
          : { state: mode };
      },
    }, {
      disconnected: signal,
      pull: async () => { fallbackCalls++; return { state: 'unavailable' }; },
    }],
  };
  assert.equal(watchCodeOutput(opts), undefined);
  const watch = watchCodeOutput({ ...opts, enabled: true })!;
  assert.deepEqual(await watch.resume(), { state: 'unavailable', sinceSeq: 1 });
  mode = 'gap';
  assert.deepEqual(await watch.resume(), { state: 'history-required', sinceSeq: 1 });
  mode = 'denied';
  const denied = watchCodeOutput({ ...opts, enabled: true })!;
  assert.deepEqual(await denied.resume(), { state: 'denied', sinceSeq: 1 });
  assert.equal(fallbackCalls, 1);
});

for (const state of ['denied', 'history-required'] as const) {
  test(`a settled ${state} stays final when the route disconnects immediately`, { timeout: 3_000 }, async t => {
    const scope: CodeOutputScope = { accountId: 'fixture', deviceId: 'client', computerId: 'host', generation: '1',
      repoId: 'fixture/app', workspace: { kind: 'main' }, revision: '1', requestId: id(1) };
    const auth = new AbortController(), local = new AbortController(), relay = new AbortController();
    let fallbackCalls = 0, delivered = 0;
    const watch = watchCodeOutput({ enabled: true, sinceSeq: 1,
      session: { permission: 'code-output', scope, expiresAt: Date.now() + 10_000, signal: auth.signal },
      current: () => true, deliver: () => { delivered++; }, routes: () => [{
        disconnected: local.signal,
        pull: () => new Promise<CodeOutputReply>(resolve => setImmediate(() => {
          resolve({ state });
          local.abort();
        })),
      }, {
        disconnected: relay.signal,
        async pull({ sinceSeq }) {
          fallbackCalls++;
          return { state: 'ready', scope, sinceSeq, frames: [{ seq: 2,
            event: { type: 'done', requestId: scope.requestId, text: 'Must stay private' } }], terminal: true };
        },
      }],
    })!;
    t.after(watch.close);
    assert.deepEqual(await watch.resume(), { state, sinceSeq: 1 });
    assert.deepEqual(await watch.resume(), { state, sinceSeq: 1 });
    assert.equal(watch.sinceSeq, 1);
    assert.equal(fallbackCalls, 0);
    assert.equal(delivered, 0);
  });
}

test('sign-out drops an in-flight page before any consumer sees it', async () => {
  const scope: CodeOutputScope = { accountId: 'fixture', deviceId: 'client', computerId: 'host', generation: '1',
    repoId: 'fixture/app', workspace: { kind: 'main' }, revision: '1', requestId: id(1) };
  const auth = new AbortController();
  const session: CodeOutputSession = { permission: 'code-output', scope, expiresAt: Date.now() + 10_000, signal: auth.signal };
  const pending = deferred<CodeOutputReply>();
  const entered = deferred<void>();
  const watch = watchCodeOutput({ enabled: true, session, sinceSeq: 1, current: () => true,
    deliver: () => assert.fail('Late private output'), routes: () => [{
      disconnected: new AbortController().signal,
      pull: () => { entered.resolve(); return pending.promise; },
    }],
  })!;
  const running = watch.resume();
  await entered.promise;
  auth.abort();
  assert.deepEqual(await running, { state: 'stopped', sinceSeq: 1 });
  pending.resolve({ state: 'ready', scope, sinceSeq: 1, frames: [{ seq: 2,
    event: { type: 'done', requestId: scope.requestId, text: 'late' } }], terminal: true });
});

test('backpressure keeps one page in flight and revocation stops an unacknowledged delivery', async () => {
  const scope: CodeOutputScope = { accountId: 'fixture', deviceId: 'client', computerId: 'host', generation: '1',
    repoId: 'fixture/app', workspace: { kind: 'main' }, revision: '1', requestId: id(1) };
  const controller = new AbortController();
  const entered = deferred<void>(), acknowledged = deferred<void>();
  let pulls = 0;
  const watch = watchCodeOutput({ enabled: true, sinceSeq: 1,
    session: { permission: 'code-output', scope, expiresAt: Date.now() + 10_000, signal: controller.signal },
    current: () => true, routes: () => [{
      disconnected: new AbortController().signal,
      async pull() {
        pulls++;
        return { state: 'ready', scope, sinceSeq: 1, terminal: false,
          frames: [{ seq: 2, event: { type: 'delta', requestId: scope.requestId, text: 'Slow consumer' } }] };
      },
    }],
    async deliver() { entered.resolve(); await acknowledged.promise; },
  })!;
  const running = watch.resume();
  await entered.promise;
  assert.equal(watch.sinceSeq, 1);
  assert.equal(pulls, 1);
  controller.abort();
  assert.deepEqual(await running, { state: 'stopped', sinceSeq: 1 });
  acknowledged.resolve();
  assert.equal(pulls, 1);
});
