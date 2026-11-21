import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { uuidv7 } from 'uuidv7';
import type { AgentExecutor, ExecutorRunInput } from '@lucidity/runtime';
import type { LucidInvocation, LucidInvocationContext } from '@lucidity/shared';
import type { InvocationCoding } from './coding/lucidRouting.js';
import { RuntimeStore } from './runtimeStore.js';
import { WorkAdmission } from './updates/admission.js';
import { LucidInvocationWorker, type InvocationApi } from './lucidInvocations.js';

function fixture(admission?: WorkAdmission) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-invocations-test-'));
  let store = new RuntimeStore(join(dir, 'runtime.sqlite'));
  const account = { apiUrl: 'https://synthetic.invalid', apiKey: 'alice' };
  const controller = new AbortController();
  const source = { kind: 'message' as const, conversationId: uuidv7(), messageId: uuidv7() };
  const invocation: LucidInvocation = { id: uuidv7(), invokerId: uuidv7(), source, status: 'queued',
    detail: 'Waiting', replyId: uuidv7(), createdAt: new Date().toISOString(), updatedAt: new Date().toISOString() };
  const context: LucidInvocationContext = { invocationId: invocation.id, source,
    invoker: { id: invocation.invokerId, name: 'Alice', handle: 'alice' }, instruction: '@lucid when did Bob last reply?',
    requestedAt: '2026-11-20T17:00:00.000Z', discussionHasMore: true,
    participants: [{ id: 'bob', name: 'Bob', handle: 'bob' }],
    discussion: [{ id: 'prior', author: 'Bob', authorId: 'bob', authorHandle: 'bob', kind: 'human', content: 'See you soon', createdAt: '2026-11-19T12:00:00.000Z', replyToId: null }] };
  const calls: { account: string; action: string }[] = [];
  const inputs: ExecutorRunInput[] = [];
  let claimed: string | undefined, published = 0;
  let loseClaim = false, loseCompletion = false, offline = false;
  let execute = async (_input: ExecutorRunInput) => ({ text: 'Shared answer' });
  const client: InvocationApi = {
    pending: async () => { if (offline) throw new Error('Offline'); return ['queued', 'running'].includes(invocation.status) ? [{ ...invocation }] : []; },
    act: async (_id, body) => {
      calls.push({ account: account.apiKey, action: body.action });
      if (offline) throw new Error('Offline');
      if (claimed) assert.equal(body.claimToken, claimed);
      if (body.action === 'claim' && ['queued', 'running'].includes(invocation.status)) {
        claimed = body.claimToken; invocation.status = 'running';
        if (loseClaim) { loseClaim = false; throw new Error('Lost claim response'); }
        return { invocation: { ...invocation }, context };
      }
      if (body.action === 'complete' && invocation.status === 'running') { invocation.status = 'completed'; published++; }
      if (body.action === 'fail' && invocation.status === 'running') invocation.status = 'failed';
      if (body.action === 'complete' && loseCompletion) { loseCompletion = false; throw new Error('Lost completion response'); }
      return { invocation: { ...invocation } };
    },
  };
  const executor: AgentExecutor = { name: 'fake', run: (input) => { inputs.push(input); return execute(input); } };
  const worker = (coding?: InvocationCoding, mcp?: ConstructorParameters<typeof LucidInvocationWorker>[0]['mcp']) => new LucidInvocationWorker({ admission, coding, mcp, account: () => account, store, executor,
    api: () => client, signal: controller.signal, heartbeatMs: 5 });
  return { worker, invocation, context, inputs, calls, account, controller,
    set execute(value: typeof execute) { execute = value; },
    set offline(value: boolean) { offline = value; },
    set loseClaim(value: boolean) { loseClaim = value; },
    set loseCompletion(value: boolean) { loseCompletion = value; },
    get published() { return published; },
    restart: () => { store.close(); store = new RuntimeStore(join(dir, 'runtime.sqlite')); },
    close: () => { controller.abort(); store.close(); rmSync(dir, { recursive: true, force: true }); },
  };
}

test('offline requests recover once with source-only context and no tools or repository', async () => {
  const f = fixture();
  try {
    f.offline = true;
    await assert.rejects(f.worker().tick()); assert.equal(f.inputs.length, 0);
    f.offline = false;
    f.execute = async (input) => {
      assert.deepEqual(readdirSync(input.cwd!), []);
      assert.equal(input.noTools, true); assert.equal(input.isolateContext, true);
      assert.equal(input.mcp, undefined); assert.equal(input.resume, undefined); assert.equal(input.permissionMode, undefined);
      assert.equal(JSON.parse(input.userPrompt).source.messageId, f.invocation.source.kind === 'message' && f.invocation.source.messageId);
      return { text: 'Shared answer' };
    };
    const worker = f.worker();
    await Promise.all([worker.tick(), worker.tick()]);
    await worker.tick();
    assert.equal(f.inputs.length, 1); assert.equal(f.published, 1);
    assert.equal(existsSync(f.inputs[0]!.cwd!), false);
  } finally { f.close(); }
});

test('shared requests get the invoker MCP catalog with writes and deletes and never replay successful actions', async () => {
  for (const kind of ['message', 'comment'] as const) {
    const f = fixture();
    try {
      let configured = 0;
      const mcp = { configPath: '/synthetic/mcp.json', allowedTools: ['mcp__lucidity__*'] };
      if (kind === 'comment') f.context.source = f.invocation.source = { kind, taskId: uuidv7(), commentId: uuidv7() };
      f.execute = async (input) => {
        assert.equal(input.noTools, false);
        assert.equal(input.isolateContext, true);
        assert.deepEqual(input.mcp, mcp);
        assert.equal(input.resume, undefined);
        assert.match(input.systemPrompt!, /explicitly requested writes and deletes/);
        assert.match(input.systemPrompt!, /request was sent with @lucid from Lucidity Chat/);
        assert.match(input.systemPrompt!, /Agent-authored messages are not human replies/);
        assert.match(input.systemPrompt!, /missing entries do not prove somebody never replied/);
        assert.match(input.systemPrompt!, /search_conversations searches saved Code history/);
        assert.deepEqual(JSON.parse(input.userPrompt), f.context);
        assert.match(input.systemPrompt!, /final answer is private to the invoking user/);
        assert.match(input.systemPrompt!, /Only create a shared message or comment when the user explicitly asks/);
        return { text: 'Moved the requested task to Trash.' };
      };
      const worker = f.worker(undefined, (account, directory) => {
        configured++;
        assert.deepEqual(account, f.account);
        assert.ok(existsSync(directory));
        return mcp;
      });
      f.loseCompletion = true;
      await assert.rejects(worker.tick());
      await worker.tick();
      assert.equal(configured, 1);
      assert.equal(f.inputs.length, 1);
      assert.equal(f.published, 1);
      assert.equal(existsSync(f.inputs[0]!.cwd!), false);
    } finally { f.close(); }
  }
});

test('lost claim and completion responses recover across restarts without duplicate inference or output', async () => {
  const f = fixture();
  try {
    f.loseClaim = true;
    await assert.rejects(f.worker().tick()); assert.equal(f.inputs.length, 0);
    f.restart(); f.loseCompletion = true;
    await assert.rejects(f.worker().tick());
    assert.equal(f.inputs.length, 1); assert.equal(f.published, 1);
    f.restart(); await f.worker().tick();
    assert.equal(f.inputs.length, 1); assert.equal(f.published, 1);
  } finally { f.close(); }
});

test('a process interrupted during inference fails visibly on recovery and never repeats the run', async () => {
  const f = fixture();
  try {
    let started!: () => void;
    const ready = new Promise<void>((resolve) => { started = resolve; });
    let finish!: () => void;
    f.execute = async () => { started(); await new Promise<void>((resolve) => { finish = resolve; }); return { text: 'Interrupted answer' }; };
    const tick = f.worker().tick(); await ready;
    // A new consumer sees only the durable started receipt, as after process loss.
    await f.worker().tick();
    assert.equal(f.invocation.status, 'failed');
    finish(); await tick;
    assert.equal(f.inputs.length, 1); assert.equal(f.published, 0);
  } finally { f.close(); }
});

test('Stop, invalidation and account change abort inference and cannot publish to another account', async () => {
  for (const change of ['stopped', 'invalidated', 'account'] as const) {
    const f = fixture();
    try {
      f.execute = async (input) => {
        if (change === 'account') f.account.apiKey = 'bob';
        else f.invocation.status = change;
        await new Promise<void>((resolve) => input.signal!.addEventListener('abort', () => resolve(), { once: true }));
        return { text: 'Too late' };
      };
      await f.worker().tick();
      assert.equal(f.published, 0);
      assert.ok(f.inputs[0]!.signal!.aborted);
      assert.ok(f.calls.every((call) => call.account === 'alice'));
    } finally { f.close(); }
  }
});

test('failed inference and an oversized response fail once without publishing raw provider errors', async () => {
  for (const throws of [true, false]) {
    const f = fixture();
    try {
      f.execute = async () => { if (throws) throw new Error('PRIVATE provider details'); return { text: 'x'.repeat(4001) }; };
      await f.worker().tick(); await f.worker().tick();
      assert.equal(f.invocation.status, 'failed'); assert.equal(f.inputs.length, 1); assert.equal(f.published, 0);
      assert.ok(!JSON.stringify(f.calls).includes('PRIVATE'));
    } finally { f.close(); }
  }
});


test('repository routing waits durably without publishing, and general requests keep the isolated answer path', async () => {
  for (const handled of [true, false]) {
    const f = fixture();
    try {
      let calls = 0;
      const coding: InvocationCoding = { handle: async (input) => {
        calls++; assert.equal(input.claimed.context?.invocationId, f.invocation.id); return handled;
      }, drain: async () => {} };
      await f.worker(coding).tick();
      f.restart(); await f.worker(coding).tick();
      assert.equal(f.published, handled ? 0 : 1);
      assert.equal(f.inputs.length, handled ? 0 : 1);
      assert.equal(calls, handled ? 2 : 1);
      assert.ok(!f.calls.some((call) => call.action === 'routing'));
    } finally { f.close(); }
  }
});


test('update pause stops claims while allowing the current invocation to persist and deliver its result', async () => {
  const admission = new WorkAdmission(), f = fixture(admission);
  let finish!: () => void, started!: () => void;
  const completion = new Promise<void>((resolve) => { finish = resolve; });
  const running = new Promise<void>((resolve) => { started = resolve; });
  try {
    const worker = f.worker();
    await worker.tick();
    assert.equal(f.calls.length, 0);
    admission.resume();
    f.execute = async (input) => {
      started(); await completion;
      assert.equal(input.signal?.aborted, false);
      return { text: 'Finished before restart' };
    };
    const tick = worker.tick();
    await running;
    let drained = false;
    const drain = admission.pause().then(() => { drained = true; });
    await new Promise<void>((resolve) => setImmediate(resolve));
    assert.equal(drained, false);
    finish();
    await drain;
    await tick;
    assert.equal(f.published, 1);
    assert.equal(f.invocation.status, 'completed');
    await worker.tick();
    assert.equal(f.inputs.length, 1);
    assert.equal(existsSync(f.inputs[0]!.cwd!), false);
  } finally { finish(); f.close(); }
});
