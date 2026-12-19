import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { query, Options, SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { ClaudeAgentExecutor } from './claudeAgent.js';
import { AsyncQueue } from './asyncQueue.js';
import type { SessionEvent } from './sessionRetention.js';
import type { ProviderRunRef } from './types.js';

function fixture(afterResult?: SDKMessage | ((prompt: SDKUserMessage, sessionId: string) => SDKMessage)) {
  const queries: { options: Options; closed: boolean; prompts: SDKUserMessage[]; input: AsyncQueue<SDKUserMessage> }[] = [];
  const factory = ((args: Parameters<typeof query>[0]) => {
    const input = args.prompt as AsyncQueue<SDKUserMessage>;
    const state = { options: args.options!, closed: false, prompts: [] as SDKUserMessage[], input };
    queries.push(state);
    const sessionId = args.options?.resume ?? `session-${queries.length}`;
    const abort = () => input.end(new Error('native aborted'));
    args.options?.abortController?.signal.addEventListener('abort', abort, { once: true });
    return Object.assign((async function* () {
      yield { type: 'system', subtype: 'init', session_id: sessionId } as SDKMessage;
      for await (const prompt of input) {
        state.prompts.push(prompt);
        yield { type: 'stream_event', event: { type: 'content_block_delta', delta: { type: 'text_delta', text: 'working' } } } as SDKMessage;
        if (args.options?.abortController?.signal.aborted) throw Error('native aborted');
        yield { type: 'result', subtype: 'success', is_error: false, result: `reply-${state.prompts.length}`,
          session_id: sessionId, total_cost_usd: state.prompts.length } as SDKMessage;
        if (afterResult) yield typeof afterResult === 'function' ? afterResult(prompt, sessionId) : afterResult;
      }
    })(), {
      accountInfo: async () => ({ apiProvider: 'firstParty', tokenSource: 'claude.ai' }),
      close() { state.closed = true; input.end(); args.options?.abortController?.signal.removeEventListener('abort', abort); },
    });
  }) as typeof query;
  return { queries, factory };
}

test('Claude reuses the live query across messages with independent costs, signals and recovery records', async () => {
  const { queries, factory } = fixture();
  const events: SessionEvent[] = [], recovery: ProviderRunRef[] = [];
  const executor = new ClaudeAgentExecutor({ query: factory, onSessionEvent: (event) => events.push(event) });
  const firstSignal = new AbortController();
  try {
    const first = await executor.run({ userPrompt: 'first', signal: firstSignal.signal, timeoutMs: 30 });
    firstSignal.abort();
    await new Promise((resolve) => setTimeout(resolve, 40));
    assert.equal(queries[0]!.options.abortController!.signal.aborted, false);
    const second = await executor.run({ userPrompt: 'second', resume: first.sessionId, onRecovery: (ref) => recovery.push(ref) });
    assert.equal(second.text, 'reply-2');
    assert.equal(second.costUsd, 1);
    assert.equal(queries.length, 1);
    assert.equal(queries[0]!.prompts.length, 2);
    assert.ok(recovery.some((ref) => ref.sessionId === first.sessionId));
    assert.ok(recovery.some((ref) => ref.turnId === queries[0]!.prompts[1]!.uuid));
    assert.deepEqual(events.filter((e) => e.durationMs !== undefined).map((e) => e.action), ['started', 'reused']);
  } finally { await executor.dispose(); }
  assert.equal(queries[0]!.closed, true);
});

test('Claude drains the completed command receipt after a result and reuses the process', async () => {
  const { queries, factory } = fixture((prompt, sessionId) => ({ type: 'command_lifecycle', state: 'completed',
    command_uuid: prompt.uuid, session_id: sessionId } as unknown as SDKMessage));
  const executor = new ClaudeAgentExecutor({ query: factory });
  try {
    const first = await executor.run({ userPrompt: 'first' });
    await new Promise(resolve => setImmediate(resolve));
    const second = await executor.run({ userPrompt: 'second', resume: first.sessionId });
    assert.equal(queries.length, 1);
    assert.equal(second.text, 'reply-2');
  } finally { await executor.dispose(); }
});

test('idle lifecycle events for unknown commands or new work still close the process', async () => {
  for (const mode of ['unknown-command', 'wrong-session', 'queued', 'started']) {
    const { queries, factory } = fixture((prompt, sessionId) => ({ type: 'command_lifecycle',
      state: mode === 'queued' || mode === 'started' ? mode : 'completed',
      command_uuid: mode === 'unknown-command' ? 'another-command' : prompt.uuid,
      session_id: mode === 'wrong-session' ? 'another-session' : sessionId } as unknown as SDKMessage));
    const executor = new ClaudeAgentExecutor({ query: factory });
    try {
      const first = await executor.run({ userPrompt: 'first' });
      await new Promise(resolve => setImmediate(resolve));
      assert.equal(queries[0]!.closed, true, mode);
      await executor.run({ userPrompt: 'second', resume: first.sessionId });
      assert.equal(queries.length, 2, mode);
    } finally { await executor.dispose(); }
  }
});

test('retained approvals use only the current owner and deny after the turn settles', async () => {
  const { queries, factory } = fixture();
  const executor = new ClaudeAgentExecutor({ query: factory });
  let oldCalls = 0, newCalls = 0;
  const ctx = { signal: new AbortController().signal, toolUseID: 'tool', requestId: 'approval' };
  try {
    const first = await executor.run({ userPrompt: 'first', onApproval: async () => { oldCalls++; return true; } });
    assert.equal((await queries[0]!.options.canUseTool!('Write', {}, ctx))?.behavior, 'deny');
    for await (const event of executor.runStream({ userPrompt: 'next', resume: first.sessionId,
      onApproval: async () => { newCalls++; return true; } })) {
      if (event.type === 'delta')
        assert.equal((await queries[0]!.options.canUseTool!('Write', {}, ctx))?.behavior, 'allow');
    }
    assert.equal(oldCalls, 0);
    assert.equal(newCalls, 1);
  } finally { await executor.dispose(); }
});

test('Claude closes changed permissions, model, instructions, environment and MCP before resuming', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'claude-retention-'));
  const configPath = join(dir, 'mcp.json');
  try {
    for (const change of ['permissionMode', 'model', 'systemPrompt', 'env', 'mcp']) {
      const { queries, factory } = fixture();
      const executor = new ClaudeAgentExecutor({ query: factory });
      writeFileSync(configPath, JSON.stringify({ mcpServers: {} }));
      const input = { userPrompt: 'first', permissionMode: 'plan' as const, model: 'old', systemPrompt: 'old', env: { TEST: 'old' }, mcp: { configPath } };
      try {
        const first = await executor.run(input);
        const next = { ...input, userPrompt: 'second', resume: first.sessionId };
        if (change === 'mcp') writeFileSync(configPath, JSON.stringify({ mcpServers: { test: { command: 'test-only' } } }));
        else Object.assign(next, { [change]: change === 'env' ? { TEST: 'new' } : change === 'permissionMode' ? 'auto' : 'new' });
        await executor.run(next);
        assert.equal(queries.length, 2, change);
        assert.equal(queries[0]!.closed, true, change);
        assert.equal(queries[1]!.options.resume, first.sessionId);
      } finally { await executor.dispose(); }
    }
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test('interrupting a reused query closes it and the next explicit message resumes once', async () => {
  const { queries, factory } = fixture();
  const executor = new ClaudeAgentExecutor({ query: factory });
  try {
    const first = await executor.run({ userPrompt: 'first' });
    await assert.rejects(async () => {
      for await (const event of executor.runStream({ userPrompt: 'second', resume: first.sessionId, requestId: 'second' }))
        if (event.type === 'delta') await executor.interrupt('second');
    }, { name: 'AbortError' });
    assert.equal(queries[0]!.closed, true);
    await executor.run({ userPrompt: 'third', resume: first.sessionId });
    assert.equal(queries.length, 2);
    assert.equal(queries[1]!.options.resume, first.sessionId);
    assert.equal(queries[1]!.prompts.length, 1);
  } finally { await executor.dispose(); }
});

test('idle death, expiry and disabled retention reopen only on the next explicit prompt', async () => {
  for (const mode of ['death', 'expiry', 'disabled']) {
    const { queries, factory } = fixture();
    const executor = new ClaudeAgentExecutor({ query: factory, sessionRetention: {
      maxIdleSessions: mode === 'disabled' ? 0 : 2, idleTtlMs: mode === 'expiry' ? 5 : 60_000,
    } });
    try {
      const first = await executor.run({ userPrompt: 'first' });
      if (mode === 'death') queries[0]!.input.end(Error('disconnected'));
      await new Promise((resolve) => setTimeout(resolve, 20));
      assert.equal(queries.length, 1);
      assert.equal(queries[0]!.closed, true);
      await executor.run({ userPrompt: 'second', resume: first.sessionId });
      assert.equal(queries.length, 2);
      assert.equal(queries[1]!.options.resume, first.sessionId);
    } finally { await executor.dispose(); }
  }
});

test('unsolicited idle output is never attributed to the next message', async () => {
  const { queries, factory } = fixture({ type: 'result', subtype: 'success', result: 'stale reply', session_id: 's' } as SDKMessage);
  const executor = new ClaudeAgentExecutor({ query: factory });
  try {
    const first = await executor.run({ userPrompt: 'first' });
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(queries[0]!.closed, true);
    const second = await executor.run({ userPrompt: 'second', resume: first.sessionId });
    assert.equal(second.text, 'reply-1');
    assert.equal(queries.length, 2);
  } finally { await executor.dispose(); }
});

test('a failed recovery write closes the retained query before sending another prompt', async () => {
  const { queries, factory } = fixture();
  const executor = new ClaudeAgentExecutor({ query: factory });
  try {
    const first = await executor.run({ userPrompt: 'first' });
    await assert.rejects(executor.run({ userPrompt: 'second', resume: first.sessionId,
      onRecovery: () => { throw Error('disk full'); } }), /disk full/);
    assert.equal(queries.length, 1);
    assert.equal(queries[0]!.closed, true);
    assert.equal(queries[0]!.prompts.length, 1);
  } finally { await executor.dispose(); }
});

test('an approval that resolves after completion cannot authorize the retained process', async () => {
  const { queries, factory } = fixture();
  const executor = new ClaudeAgentExecutor({ query: factory });
  let resolve!: (value: boolean) => void;
  const permission = new Promise<boolean>((done) => { resolve = done; });
  let decision: ReturnType<NonNullable<Options['canUseTool']>> | undefined;
  try {
    for await (const event of executor.runStream({ userPrompt: 'first', onApproval: () => permission })) {
      if (event.type === 'delta') decision = queries[0]!.options.canUseTool!('Write', {}, {
        signal: new AbortController().signal, toolUseID: 'tool', requestId: 'approval',
      });
    }
    resolve(true);
    assert.equal((await decision)?.behavior, 'deny');
  } finally { resolve(false); await executor.dispose(); }
});

test('Claude rechecks the route before a live correction and after yielding a retained session', async t => {
  const { queries, factory } = fixture();
  const executor = new ClaudeAgentExecutor({ query: factory });
  t.after(() => executor.dispose());
  let blocked = false;
  const assertRoute = () => { if (blocked) throw Error('Route changed'); };
  for await (const event of executor.runStream({ userPrompt: 'first', requestId: 'active', assertRoute })) {
    if (event.type !== 'delta') continue;
    blocked = true;
    await assert.rejects(executor.steer('active', 'secret'), /Route changed/);
  }
  blocked = false;
  await assert.rejects(async () => {
    for await (const event of executor.runStream({ userPrompt: 'next', resume: 'session-1', assertRoute })) {
      if (event.type === 'session') blocked = true;
    }
  }, /Route changed/);
  assert.equal(queries.length, 1);
  assert.equal(queries[0]!.prompts.length, 1);
});

function fastFixture(state: string | undefined, reason?: string, supported = true) {
  const { factory, queries } = fixture();
  const executor = new ClaudeAgentExecutor({ query: args => Object.assign(factory(args), {
    async supportedModels() {
      return [{ value: 'opus', resolvedModel: 'fixture', displayName: 'Fixture', description: '', supportsFastMode: supported }];
    },
    async initializationResult() { return { fast_mode_state: state, fast_mode_disabled_reason: reason }; },
  }) });
  return { executor, queries };
}

test('Claude uses a single flag-scoped query between normal turns on the same native session', async () => {
  const { executor, queries } = fastFixture('on');
  const input = { userPrompt: 'go', model: 'fixture' };
  const fastMode = { provider: 'claude', model: 'fixture' } as const;
  try {
    const { sessionId: resume } = await executor.run(input);
    await executor.run({ ...input, resume, fastMode });
    assert.ok(queries[0]?.closed);
    assert.ok(queries[1]?.closed);
    await executor.run({ ...input, resume });
    await executor.run({ ...input, resume });
    assert.deepEqual(queries.map(q => q.options.settings), [undefined, { fastMode: true }, undefined]);
    assert.deepEqual(queries.map(q => q.options.resume), [undefined, resume, resume]);
    assert.deepEqual(queries.map(q => q.prompts.length), [1, 1, 2]);
  } finally { await executor.dispose(); }
});

test('Claude checks capability and actual Fast state before sending a prompt', async () => {
  const fastMode = { provider: 'claude', model: 'fixture' } as const;
  for (const [state, reason, supported, advertised] of [
    ['off', undefined, true, true],
    ['cooldown', undefined, true, false],
    [undefined, undefined, true, false],
    ['on', 'extra_usage_disabled', true, false],
    ['on', undefined, false, false],
  ] as const) {
    const { executor, queries } = fastFixture(state, reason, supported);
    try {
      assert.equal((await executor.models())[0]?.supportsFastMode === true, advertised);
      await assert.rejects(executor.run({ userPrompt: 'go', fastMode, model: 'fixture' }), /Fast mode/);
      await assert.rejects(executor.run({ userPrompt: 'go', fastMode, model: 'other' }), /Fast mode/);
      assert.ok(queries.every(q => q.prompts.length === 0 && q.closed));
    } finally { await executor.dispose(); }
  }
});
