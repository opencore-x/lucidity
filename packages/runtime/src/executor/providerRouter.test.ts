import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderRouter,
  encodeSession,
  decodeSession,
} from './providerRouter.js';
import type { AgentExecutor, ExecutorRunInput } from './types.js';

test('a lost connection after native acceptance is not replayed on another provider', async () => {
  let alternateCalls = 0;
  const primary: AgentExecutor = { name: 'primary', async run() { throw new Error('Expected streaming'); },
    async *runStream(input) {
      input.onRecovery?.({ sessionId: 'accepted', turnId: 'turn-1' });
      throw new Error('ECONNRESET');
    } };
  const alternate: AgentExecutor = { name: 'alternate', async run() { return { text: '' }; },
    async *runStream() { alternateCalls++; yield { type: 'done', text: 'replayed' }; } };
  const router = new ProviderRouter({ claude: primary, codex: alternate }, () => ({ provider: 'claude' }));
  await assert.rejects(router.run({ userPrompt: 'work' }), /ECONNRESET/);
  assert.equal(alternateCalls, 0);
});

test('switching defaults never sends an old provider session or model to the new provider', async () => {
  const calls: Record<string, ExecutorRunInput[]> = { claude: [], codex: [] };
  const fake = (name: string): AgentExecutor => ({
    name,
    async run(input) {
      calls[name]!.push(input);
      return { text: name, sessionId: 'native-id' };
    },
  });
  let provider: 'claude' | 'codex' = 'claude';
  const router = new ProviderRouter(
    { claude: fake('claude'), codex: fake('codex') },
    () => ({ provider, model: provider === 'claude' ? 'opus' : 'gpt-6-astra' }),
  );
  const first = await router.run({ userPrompt: 'first' });
  provider = 'codex';
  await router.run({
    userPrompt: 'continue',
    resume: first.sessionId,
    model: 'gpt-6-astra',
  });
  assert.equal(calls.claude![1]!.resume, 'native-id');
  assert.equal(calls.claude![1]!.model, 'opus');
  assert.equal(calls.codex!.length, 0);
  const fresh = await router.run({ userPrompt: 'new conversation' });
  assert.equal(decodeSession(fresh.sessionId!).provider, 'codex');
});

test('a job scoped to a Claude model runs on the configured provider without that model', async () => {
  const calls: Record<string, ExecutorRunInput[]> = { claude: [], codex: [] };
  const fake = (name: string): AgentExecutor => ({
    name,
    async run(input) {
      calls[name]!.push(input);
      return { text: name, sessionId: 'native-id' };
    },
  });
  let provider: 'claude' | 'codex' = 'codex';
  const router = new ProviderRouter(
    { claude: fake('claude'), codex: fake('codex') },
    () => ({ provider, model: provider === 'codex' ? 'gpt-6-astra' : 'opus' }),
  );
  const job = {
    userPrompt: 'review',
    modelPreferences: { provider: 'claude', model: 'sonnet', effort: 'low' },
  } as const;
  await router.run(job);
  assert.equal(calls.codex![0]!.model, 'gpt-6-astra');
  provider = 'claude';
  await router.run(job);
  assert.equal(calls.claude![0]!.model, 'sonnet');
  assert.equal(calls.claude![0]!.effort, 'low');
});

test('a requested provider starts a new session there, but never overrides a resumed one', async () => {
  const calls: Record<string, ExecutorRunInput[]> = { claude: [], codex: [] };
  const fake = (name: string): AgentExecutor => ({
    name,
    async run(input) {
      calls[name]!.push(input);
      return { text: name, sessionId: `${name}-thread` };
    },
  });
  const router = new ProviderRouter(
    { claude: fake('claude'), codex: fake('codex') },
    () => ({ provider: 'codex', model: 'gpt-6-astra' }),
  );
  // Codex is out of allowance, so the conversation continues on Claude.
  const moved = await router.run({ userPrompt: 'carry on', provider: 'claude', model: 'gpt-6-astra' });
  assert.equal(calls.claude!.length, 1);
  assert.equal(calls.codex!.length, 0);
  // Codex's model alias never reaches Claude, and the new session is recorded as Claude's.
  assert.equal(calls.claude![0]!.model, undefined);
  assert.equal(decodeSession(moved.sessionId!).provider, 'claude');
  // The session decides from then on, whatever is requested alongside it.
  await router.run({ userPrompt: 'next', resume: moved.sessionId, provider: 'codex' });
  assert.equal(calls.claude!.length, 2);
  assert.equal(calls.claude![1]!.resume, 'claude-thread');
});

test('legacy handles resolve to Claude, malformed envelopes fail without starting anything', () => {
  assert.deepEqual(decodeSession('legacy-uuid'), {
    provider: 'claude',
    id: 'legacy-uuid',
  });
  assert.throws(
    () => decodeSession('lucidity-session:bad'),
    /Invalid provider session/,
  );
  assert.deepEqual(
    decodeSession(encodeSession({ provider: 'codex', id: 'thread' })),
    { provider: 'codex', id: 'thread' },
  );
});

test('provider defaults omit overrides for new and resumed turns; explicit choices survive', async () => {
  const calls: ExecutorRunInput[] = [];
  const fake: AgentExecutor = {
    name: 'fake',
    async run(input) {
      calls.push(input);
      return { text: '', sessionId: 'native' };
    },
  };
  const router = new ProviderRouter({ claude: fake, codex: fake }, () => ({
    provider: 'codex',
    model: 'default',
    effort: 'auto',
  }));
  const first = await router.run({ userPrompt: 'new' });
  await router.run({ userPrompt: 'continue', resume: first.sessionId });
  assert.equal(calls[0]?.model, undefined);
  assert.equal(calls[0]?.effort, undefined);
  assert.equal(calls[1]?.model, undefined);
  assert.equal(calls[1]?.effort, undefined);
  assert.equal(calls[1]?.resume, 'native');
  await router.run({
    userPrompt: 'explicit',
    model: 'saved-model',
    effort: 'max',
  });
  assert.equal(calls[2]?.model, 'saved-model');
  assert.equal(calls[2]?.effort, 'max');
});

test('live High and XHigh settings reach the next message of an existing same-provider conversation', async () => {
  const calls: ExecutorRunInput[] = [];
  const engine: AgentExecutor = {
    name: 'fixture',
    async run(input) {
      calls.push(input);
      return { text: 'ok', sessionId: 'thread' };
    },
  };
  let effort = 'medium';
  const router = new ProviderRouter({ claude: engine, codex: engine }, () => ({
    provider: 'codex',
    model: 'model-a',
    effort,
  }));
  let reply = await router.run({ userPrompt: 'first' });
  for (const next of ['high', 'xhigh']) {
    effort = next;
    reply = await router.run({ userPrompt: 'next', resume: reply.sessionId });
    assert.equal(calls.at(-1)?.effort, next);
    assert.equal(calls.at(-1)?.resume, 'thread');
  }
});

test('conversation overrides respect provider affinity and automatic selections', async () => {
  const calls: ExecutorRunInput[] = [];
  const engine: AgentExecutor = { name: 'fixture', async run(input) { calls.push(input); return { text: 'ok' }; } };
  const router = new ProviderRouter({ claude: engine, codex: engine }, () => ({ provider: 'codex', model: 'global', effort: 'high' }));
  const resume = encodeSession({ provider: 'claude', id: 'claude-thread', model: 'retained', effort: 'low' });
  await router.run({ userPrompt: 'same conversation', resume, modelPreferences: { provider: 'claude', model: 'chosen', effort: 'max' } });
  assert.equal(calls.at(-1)?.model, 'chosen');
  assert.equal(calls.at(-1)?.effort, 'max');
  assert.equal(calls.at(-1)?.resume, 'claude-thread');
  await router.run({ userPrompt: 'wrong provider', resume, modelPreferences: { provider: 'codex', model: 'other', effort: 'high' } });
  assert.equal(calls.at(-1)?.model, 'retained');
  assert.equal(calls.at(-1)?.effort, 'low');
  await router.run({ userPrompt: 'automatic', resume, modelPreferences: { provider: 'claude', model: 'default', effort: 'auto' } });
  assert.equal(calls.at(-1)?.model, undefined);
  assert.equal(calls.at(-1)?.effort, undefined);
});

test('tool-free AI requests retry once on the other provider with a clean model and session', async () => {
  for (const problem of ['Claude needs subscription authentication.', 'Usage limit reached', '503 Service unavailable']) {
    const calls: Array<{ provider: string; input: ExecutorRunInput }> = [];
    const engine = (provider: 'claude' | 'codex'): AgentExecutor => ({
      name: provider,
      async run(input) {
        calls.push({ provider, input });
        if (provider === 'claude') throw new Error(problem);
        return { text: 'summary', sessionId: 'codex-session' };
      },
    });
    const router = new ProviderRouter({ claude: engine('claude'), codex: engine('codex') },
      () => ({ provider: 'claude', model: 'haiku', effort: 'low' }));
    const result = await router.run({ userPrompt: 'summarize', noTools: true, isolateContext: true,
      sessionId: 'claude-session', outputSchema: { type: 'object' },
      modelPreferences: { provider: 'claude', model: 'sonnet', effort: 'high' } });
    assert.deepEqual(calls.map(c => c.provider), ['claude', 'codex']);
    assert.equal(calls[1]!.input.model, undefined);
    assert.equal(calls[1]!.input.sessionId, undefined);
    assert.equal(calls[1]!.input.noTools, true);
    assert.equal(calls[1]!.input.isolateContext, true);
    assert.deepEqual(calls[1]!.input.outputSchema, { type: 'object' });
    assert.equal(decodeSession(result.sessionId!).provider, 'codex');
  }
});

test('fresh streams fall back in either direction and retain the successful session', async () => {
  for (const first of ['claude', 'codex'] as const) {
    const calls: string[] = [];
    const engine = (provider: 'claude' | 'codex'): AgentExecutor => ({
      name: provider, async run() { throw new Error('Expected streaming'); },
      async *runStream() {
        calls.push(provider);
        yield { type: 'session', sessionId: `${provider}-session` };
        if (provider === first) throw new Error('Usage limit reached');
        yield { type: 'done', text: 'completed', sessionId: `${provider}-session` };
      },
    });
    const router = new ProviderRouter({ claude: engine('claude'), codex: engine('codex') }, () => ({ provider: first }));
    const result = await router.run({ userPrompt: 'start' });
    assert.equal(result.text, 'completed');
    assert.deepEqual(calls, [first, first === 'claude' ? 'codex' : 'claude']);
    assert.notEqual(decodeSession(result.sessionId!).provider, first);
  }
});

test('provider fallback never replays a stream after output, tools, artifacts or approval', async () => {
  for (const progress of ['delta', 'tool_call', 'artifact', 'approval'] as const) {
    let alternateCalls = 0;
    const primary: AgentExecutor = { name: 'primary', async run() { throw new Error('Expected streaming'); },
      async *runStream(input) {
        if (progress === 'delta') yield { type: 'delta', text: 'started' };
        if (progress === 'tool_call') yield { type: 'tool_call', name: 'write', phase: 'start' };
        if (progress === 'artifact') yield { type: 'artifact', artifact: {} as never };
        if (progress === 'approval') await input.onApproval!({ id: 'a', toolName: 'write', toolInput: {} });
        throw new Error('Usage limit reached');
      } };
    const alternate: AgentExecutor = { name: 'alternate', async run() { alternateCalls++; return { text: 'wrong' }; },
      async *runStream() { alternateCalls++; yield { type: 'done', text: 'wrong' }; } };
    const router = new ProviderRouter({ claude: primary, codex: alternate }, () => ({ provider: 'claude' }));
    await assert.rejects(router.run({ userPrompt: 'work', onApproval: async () => true }), /Usage limit/);
    assert.equal(alternateCalls, 0, progress);
  }
});

test('fallback is bounded and does not reset resumed sessions or retry cancellations and application errors', async () => {
  for (const scenario of ['both-fail', 'resume', 'cancel', 'application', 'unavailable', 'coordinated'] as const) {
    let calls = 0;
    const controller = new AbortController();
    const engine: AgentExecutor = { name: 'fixture', async run() {
      calls++;
      if (scenario === 'cancel') controller.abort();
      throw new Error(scenario === 'application' ? 'Invalid output schema' : 'Usage limit reached');
    } };
    const router = new ProviderRouter({ claude: engine, codex: { ...engine,
      health: () => ({ auth: scenario === 'unavailable' ? 'login_required' : 'authenticated', allowance: 'unknown' }) } },
    () => ({ provider: 'claude' }));
    await assert.rejects(router.run({ userPrompt: 'summarize', noTools: true, signal: controller.signal,
      resume: scenario === 'resume' ? 'old-session' : undefined,
      automaticFallback: scenario === 'coordinated' ? false : undefined }));
    assert.equal(calls, scenario === 'both-fail' ? 2 : 1, scenario);
  }
});
