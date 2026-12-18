import test from 'node:test';
import timers from 'node:timers/promises';
import assert from 'node:assert/strict';
import {
  ProviderRouter,
  encodeSession,
  decodeSession,
} from './providerRouter.js';
import { DEFAULT_MODEL_LOADOUTS, type ModelSlot } from '@lucidity/shared';
import { ProviderError } from './providerError.js';
import { CodexRpcError } from './codexRpc.js';
import type { AgentExecutor, ExecutorRunInput } from './types.js';

const routingTimeout = (method: string) =>
  new CodexRpcError('workspace routing discovery timed out', method, 'rejected');

test('Codex retries a cold catalog and a failed resume under one budget without changing the account', async t => {
  const wait = t.mock.method(timers, 'setTimeout', async () => {});
  let reads = 0, starts = 0, sent = 0, reports = 0;
  const codex: AgentExecutor = {
    name: 'codex',
    bindInput: input => ({ ...input, accountId: input.accountId ?? 'personal' }),
    async run() { throw Error('expected streaming'); },
    async models(input) {
      assert.equal(input?.accountId, 'work');
      if (++reads === 1) throw routingTimeout('model/list');
      return [{ id: 'astra', label: 'Astra', efforts: ['high'] }];
    },
    async *runStream(input) {
      assert.equal(input.accountId, 'work');
      assert.equal(input.resume, 'native');
      assert.equal(input.requestId, 'same');
      assert.equal(input.model, 'astra');
      input.onRecovery?.({ pid: 123 });
      if (++starts === 1) throw routingTimeout('thread/resume');
      sent++;
      yield { type: 'done', text: 'ok', sessionId: 'native' };
    },
  };
  const router = new ProviderRouter({ codex, claude: codex }, () => ({ provider: 'claude' }));
  const resume = encodeSession({ provider: 'codex', accountId: 'work', id: 'native', model: 'astra', effort: 'high' });
  const events = [];
  for await (const ev of router.runStream({ userPrompt: 'work', requestId: 'same', resume,
    onExecutionSettings: () => { reports++; } })) events.push(ev);
  assert.deepEqual(events, [
    { type: 'retry', provider: 'codex', kind: 'connection', attempt: 1, maxRetries: 2, retryInMs: 1000 },
    { type: 'retry', provider: 'codex', kind: 'connection', attempt: 2, maxRetries: 2, retryInMs: 3000 },
    { type: 'done', text: 'ok', sessionId: resume },
  ]);
  assert.deepEqual({ reads, starts, sent, reports }, { reads: 2, starts: 2, sent: 1, reports: 1 });
  assert.deepEqual(wait.mock.calls.map(call => call.arguments[0]), [1000, 3000]);
});

test('a persistent routing failure ends with a connection error and never switches providers', async t => {
  t.mock.method(timers, 'setTimeout', async () => {});
  let attempts = 0;
  const codex: AgentExecutor = { name: 'codex', async run() { throw Error('expected stream'); },
    async *runStream() { attempts++; throw routingTimeout('account/read'); } };
  const claude: AgentExecutor = { ...codex, async *runStream() { assert.fail('unexpected fallback'); } };
  const router = new ProviderRouter({ codex, claude }, () => ({ provider: 'codex' }));
  await assert.rejects(router.run({ userPrompt: 'work' }), {
    kind: 'connection', provider: 'codex', detail: 'workspace routing discovery timed out',
  });
  assert.equal(attempts, 3);
});

test('cancelling a routing retry prevents a second attempt', async () => {
  const controller = new AbortController();
  let attempts = 0;
  const codex: AgentExecutor = { name: 'codex', async run() { throw Error('expected stream'); },
    async *runStream() { attempts++; throw routingTimeout('initialize'); } };
  const router = new ProviderRouter({ codex, claude: codex }, () => ({ provider: 'codex' }));
  await assert.rejects(async () => {
    for await (const ev of router.runStream({ userPrompt: 'work', signal: controller.signal })) {
      assert.equal(ev.type, 'retry');
      setImmediate(() => controller.abort());
    }
  }, { name: 'AbortError' });
  assert.equal(attempts, 1);
});

test('never replay an ambiguous send, accepted turn, output, sign-in error or plain message', async () => {
  for (const scenario of ['turn/start', 'receipt', 'output', 'auth', 'plain']) {
    const error = scenario === 'plain' ? Error('workspace routing discovery timed out')
      : scenario === 'auth' ? new CodexRpcError('Invalid credentials', 'account/read', 'rejected')
      : routingTimeout(scenario === 'turn/start' ? scenario : 'thread/start');
    let calls = 0;
    const codex: AgentExecutor = { name: 'codex', async run() { throw Error('expected stream'); },
      async *runStream(input) {
        calls++;
        if (scenario === 'receipt') input.onRecovery?.({ turnId: 'native-turn' });
        if (scenario === 'output') yield { type: 'delta', text: 'started' };
        throw error;
      } };
    const router = new ProviderRouter({ codex, claude: codex }, () => ({ provider: 'codex' }));
    await assert.rejects(router.run({ userPrompt: 'work' }), e => e === error);
    assert.equal(calls, 1, scenario);
  }
});

test('automatic selection follows catalog changes on resume without pinning the session', async () => {
  const calls: ExecutorRunInput[] = [];
  let recommended = 'model-one';
  const executor: AgentExecutor = { name: 'fake',
    models: async () => [{ id: recommended, isDefault: true, label: recommended, efforts: ['low'] }],
    async run(input) { calls.push(input); return { text: 'ok', sessionId: 'session' }; },
    async *runStream(input) { calls.push(input); yield { type: 'done', text: 'ok', sessionId: 'session' }; },
  };
  const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'codex', model: 'default' }));
  const first = await router.run({ userPrompt: 'first', noTools: true });
  assert.equal(calls[0]?.model, 'model-one');
  assert.equal(decodeSession(first.sessionId!).model, 'default');
  recommended = 'model-two';
  await router.run({ userPrompt: 'resume', resume: first.sessionId });
  assert.equal(calls[1]?.model, 'model-two');
  assert.equal(calls[1]?.resume, 'session');
});

test('unavailable selections stop before inference, preserve explicit choices, and do not switch providers', async () => {
  let calls = 0;
  let catalogs = 0;
  const executor: AgentExecutor = { name: 'fake',
    models: async () => { catalogs++; return [{ id: 'valid', resolvedId: 'valid-version', label: 'Valid', efforts: ['low'] }]; },
    async run(input) { calls++; assert.equal(input.model, 'valid-version'); return { text: 'ok' }; },
    async *runStream() { calls++; yield { type: 'done', text: 'ok' }; },
  };
  const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'codex', model: 'removed' }));
  await assert.rejects(router.run({ userPrompt: 'work', noTools: true }), /saved model.*removed.*Choose automatically/);
  await assert.rejects(router.run({ userPrompt: 'work' }), /saved model.*removed/);
  await assert.rejects(router.run({ userPrompt: 'work', model: 'default' }), /did not return a default/);
  for (const noTools of [true, false]) {
    const before = catalogs;
    await assert.rejects(router.run({ userPrompt: 'work', noTools, model: 'overloaded-model' }), /saved model/);
    assert.equal(catalogs, before + 1, 'model names cannot trigger provider fallback');
  }
  await assert.rejects(router.run({ userPrompt: 'work', model: 'valid', effort: 'high' }), /saved effort/);
  assert.equal(calls, 0);
  await router.run({ userPrompt: 'work', noTools: true, model: 'valid-version' });
  assert.equal(calls, 1);
});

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
  for (const progress of ['delta', 'tool_call', 'attachment', 'approval'] as const) {
    let alternateCalls = 0;
    const primary: AgentExecutor = { name: 'primary', async run() { throw new Error('Expected streaming'); },
      async *runStream(input) {
        if (progress === 'delta') yield { type: 'delta', text: 'started' };
        if (progress === 'tool_call') yield { type: 'tool_call', name: 'write', phase: 'start' };
        if (progress === 'attachment') yield { type: 'attachment', attachment: {} as never };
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

test('execution receipts distinguish defaults, session affinity and workspace overrides from runtime confirmation', async () => {
  const reports: any[] = [];
  const fake: AgentExecutor = { name: 'fixture', async run() { return { text: '' }; },
    async *runStream(input) {
      input.onExecutionSettings?.({ stage: 'runtime-confirmed', evidence: 'fixture-response', settings: {
        provider: 'codex', model: 'reported-model', effort: null,
        provenance: { provider: 'provider-response', model: 'provider-response', effort: 'not-reported' } } });
      yield { type: 'done', text: 'done' };
    } };
  const router = new ProviderRouter({ claude: fake, codex: fake }, () => ({ provider: 'codex', model: 'default', effort: 'auto' }));
  assert.deepEqual(router.executionSettings({ userPrompt: '' }), { provider: 'codex', model: 'default', effort: 'auto',
    provenance: { provider: 'role-default', model: 'role-default', effort: 'role-default' } });
  const scoped = { userPrompt: '', resume: encodeSession({ provider: 'claude', id: 'old', model: 'old-model', effort: 'high' }),
    modelPreferences: { provider: 'claude' as const, model: 'opus', effort: 'max' as const } };
  assert.deepEqual(router.executionSettings(scoped), { provider: 'claude', model: 'opus', effort: 'max',
    provenance: { provider: 'session-affinity', model: 'workspace-override', effort: 'workspace-override' } });
  assert.equal(router.executionSettings({ ...scoped, modelPreferences: undefined }).provenance.model, 'session-setting');
  for await (const _ of router.runStream({ userPrompt: '', model: 'requested-alias', onExecutionSettings: r => reports.push(r) })) {}
  assert.equal(reports[0].stage, 'resolved'); assert.equal(reports[0].settings.model, 'requested-alias');
  assert.equal(reports[0].settings.provenance.model, 'request-override');
  assert.equal(reports[1].stage, 'runtime-confirmed'); assert.equal(reports[1].settings.model, 'reported-model');
  assert.equal(reports[1].settings.effort, null);
});

test('fallback reports each resolved attempt without inventing runtime confirmation', async () => {
  const reports: any[] = [];
  const failed: AgentExecutor = { name: 'failed', async run() { throw new Error('ECONNREFUSED'); },
    async *runStream() { throw new Error('ECONNREFUSED'); } };
  const succeeded: AgentExecutor = { name: 'next', async run() { return { text: 'ok' }; },
    async *runStream() { yield { type: 'done', text: 'ok' }; } };
  const router = new ProviderRouter({ claude: failed, codex: succeeded }, () => ({ provider: 'claude', model: 'opus', effort: 'high' }));
  for await (const _ of router.runStream({ userPrompt: '', onExecutionSettings: r => reports.push(r) })) {}
  assert.deepEqual(reports.map(r => [r.stage, r.settings.provider]), [['resolved', 'claude'], ['resolved', 'codex']]);
  assert.equal(reports[1].settings.model, null);
});

test('a catalog default chosen by the user supplies the model and effort and is recorded as the user default', async () => {
  const calls: ExecutorRunInput[] = [];
  const settings: unknown[] = [];
  const executor: AgentExecutor = { name: 'fake',
    models: async () => [{ id: 'sol', resolvedId: 'sol-1', label: 'Sol', isDefault: true, defaultSource: 'latest', defaultEffort: 'high', efforts: ['low', 'high'] }],
    async run(input) { calls.push(input); return { text: 'ok', sessionId: 'session' }; },
  };
  const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'codex', model: 'default', effort: 'auto' }));
  await router.run({ userPrompt: 'go', noTools: true, onExecutionSettings: event => settings.push(event) });
  assert.equal(calls[0]?.model, 'sol-1');
  assert.equal(calls[0]?.effort, 'high');
  const resolved = (settings[0] as { settings: { provenance: Record<string, string> } }).settings;
  assert.equal(resolved.provenance.model, 'user-default');
  assert.equal(resolved.provenance.effort, 'user-default');
  await router.run({ userPrompt: 'again', noTools: true, effort: 'low' });
  assert.equal(calls[1]?.effort, 'low', 'an explicit effort is kept');
});


test('loadouts skip retired models, respect order and pin the model used to start', async () => {
  const calls: string[][] = [];
  const fake = (name: 'claude' | 'codex'): AgentExecutor => ({
    name,
    models: async () => name === 'claude'
      ? [{ id: 'haiku', label: 'Haiku 5.5', efforts: ['medium'] }]
      : [{ id: 'alias', resolvedId: 'luna-v2', label: 'GPT-6.2 Luna', efforts: ['medium'] }],
    async run(input) {
      calls.push([name, input.model!, input.effort!]);
      return { text: name, sessionId: 'session' };
    },
  });
  const retired: ModelSlot = { provider: 'codex', model: 'retired', selection: 'model', effort: 'medium' };
  let slots = [retired, ...[...DEFAULT_MODEL_LOADOUTS.chat].reverse()];
  const router = new ProviderRouter({ claude: fake('claude'), codex: fake('codex') },
    () => ({ provider: slots[0]!.provider }), { loadout: () => slots });
  const first = await router.run({ userPrompt: 'new conversation', noTools: true });
  assert.equal(decodeSession(first.sessionId!).model, 'luna-v2');
  slots = DEFAULT_MODEL_LOADOUTS.chat;
  await router.run({ userPrompt: 'resume', resume: first.sessionId, noTools: true });
  assert.deepEqual(calls, [['codex', 'luna-v2', 'medium'], ['codex', 'luna-v2', 'medium']]);
});

test('loadout fallback happens only before progress and never on a resumed turn', async () => {
  let progressed = false;
  let alternateCalls = 0;
  const primary: AgentExecutor = { name: 'Claude', async run() { throw new Error('Expected streaming'); },
    async *runStream() {
      yield { type: 'session', sessionId: 'failed' };
      if (progressed) yield { type: 'delta', text: 'Started.' };
      throw new ProviderError('Usage limit reached', { kind: 'usage_limit' });
    } };
  const alternate: AgentExecutor = { name: 'Codex', async run() { throw new Error('Expected streaming'); },
    async *runStream(input) {
      alternateCalls++;
      assert.equal(input.effort, 'medium');
      yield { type: 'done', text: 'Recovered', sessionId: 'available' };
    } };
  const router = new ProviderRouter({ claude: primary, codex: alternate }, () => ({ provider: 'claude' }),
    { loadout: () => DEFAULT_MODEL_LOADOUTS.chat });
  const read = async (input: ExecutorRunInput) => {
    const events = [];
    for await (const event of router.runStream(input)) events.push(event);
    return events;
  };
  const events = await read({ userPrompt: 'try the slots' });
  assert.deepEqual(events.map(event => event.type), ['done']);
  progressed = true;
  await assert.rejects(read({ userPrompt: 'already sent output' }), /Usage limit/);
  progressed = false;
  await assert.rejects(read({ userPrompt: 'continue', resume: encodeSession({ provider: 'claude', id: 'session' }) }), /Usage limit/);
  assert.equal(alternateCalls, 1);
});

test('a legacy automatic session resumes without inheriting the new loadout model', async () => {
  const fake: AgentExecutor = { name: 'Provider',
    async models() { throw new Error('A legacy resume should keep its native selection'); },
    async run(input) {
      assert.equal(input.resume, 'old');
      assert.equal(input.model, undefined);
      return { text: 'Resumed' };
    },
  };
  const router = new ProviderRouter({ claude: fake, codex: fake }, () => ({ provider: 'codex' }),
    { loadout: () => DEFAULT_MODEL_LOADOUTS.code });
  await router.run({ userPrompt: 'Continue', noTools: true,
    resume: encodeSession({ provider: 'claude', id: 'old', model: 'default' }) });
});

test('exhausting a loadout reports the reason for each unavailable choice', async () => {
  const claude: AgentExecutor = { name: 'Claude', async run() { throw new Error('Claude Code CLI not found'); } };
  const codex: AgentExecutor = { name: 'Codex', async run() { throw new ProviderError('Sign in', { kind: 'sign_in' }); } };
  const router = new ProviderRouter({ claude, codex }, () => ({ provider: 'claude' }),
    { loadout: () => DEFAULT_MODEL_LOADOUTS.chat });
  await assert.rejects(router.run({ userPrompt: 'hello', noTools: true }),
    /Claude · haiku: provider unavailable; Codex · luna: sign in required/);
});

test('removing a restriction while the first loadout slot fails cannot authorize a provider switch', async () => {
  let locked = true;
  const primary: AgentExecutor = {
    name: 'primary', allowsAutomaticFallback: () => !locked,
    async run() { locked = false; throw new Error('Usage limit reached'); },
  };
  const router = new ProviderRouter({ claude: primary, codex: { name: 'alternate', run: async () => assert.fail() } },
    () => ({ provider: 'claude' }), { loadout: () => DEFAULT_MODEL_LOADOUTS.chat });
  await assert.rejects(router.run({ userPrompt: 'private', noTools: true }), /usage limit reached/i);
});

test('policy changes during alternate catalog discovery block legacy and loadout retries', async () => {
  for (const loadout of [undefined, () => DEFAULT_MODEL_LOADOUTS.chat]) {
    let allowed = true;
    const primary: AgentExecutor = {
      name: 'primary', allowsAutomaticFallback: () => allowed,
      async run() { throw new Error('Usage limit reached'); },
    };
    const alternate: AgentExecutor = {
      name: 'alternate',
      async models() {
        allowed = false;
        return [{ id: 'luna', label: 'GPT-6.2 Luna', efforts: ['medium'], isDefault: true }];
      },
      run: async () => assert.fail(),
    };
    const router = new ProviderRouter({ claude: primary, codex: alternate }, () => ({ provider: 'claude' }), { loadout });
    await assert.rejects(router.run({ userPrompt: 'private', noTools: true }), /routing changed/);
  }
});

test('Fast must match a supported resolved model on the actual provider, including resume', async () => {
  const calls: ExecutorRunInput[] = [];
  let supported: boolean | undefined = true;
  const executor: AgentExecutor = { name: 'fixture',
    models: async () => [{ id: 'alias', resolvedId: 'concrete', supportsFastMode: supported, label: 'Model', efforts: [] }],
    async run(input) { calls.push(input); return { text: 'ok', sessionId: 'native' }; },
  };
  const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'claude', model: 'alias' }),
    { loadout: () => [{ provider: 'claude', selection: 'model', model: 'alias', effort: 'auto' }] });
  const fastMode = { provider: 'claude', model: 'concrete' } as const;
  const input = { userPrompt: 'go', fastMode, noTools: true };
  const { sessionId } = await router.run(input);
  assert.equal(calls[0]?.model, 'concrete');
  assert.deepEqual(calls[0]?.fastMode, fastMode);
  await router.run({ ...input, resume: sessionId });
  await router.run({ ...input, resume: sessionId, fastMode: undefined });
  assert.deepEqual(calls[1]?.fastMode, fastMode);
  assert.equal(calls[2]?.fastMode, undefined);
  await assert.rejects(router.run({ ...input, resume: encodeSession({ provider: 'codex', model: 'concrete', id: 'x' }) }), /Fast mode/);
  await assert.rejects(router.run({ ...input, resume: encodeSession({ provider: 'claude', id: 'x' }) }), /Fast mode/);
  await assert.rejects(router.run({ ...input, fastMode: { ...fastMode, model: 'alias' } }), /Fast mode/);
  for (supported of [false, undefined]) await assert.rejects(router.run(input), /Fast mode/);
  delete executor.models;
  await assert.rejects(router.run(input), /Fast mode/);
  assert.equal(calls.length, 3);
});

test('Fast does not retry a failed turn on another model or provider', async () => {
  const calls: string[] = [];
  const executor: AgentExecutor = { name: 'fixture',
    models: async () => ['a', 'b'].map(id => ({ id, label: id, efforts: [], supportsFastMode: true })),
    async run(input) { calls.push(input.model!); throw new Error('ECONNRESET'); },
  };
  for (const loadout of [undefined, (): ModelSlot[] => [
    { provider: 'codex', model: 'a', selection: 'model', effort: 'auto' },
    { provider: 'codex', model: 'b', selection: 'model', effort: 'auto' },
    { provider: 'claude', model: 'a', selection: 'model', effort: 'auto' },
  ]]) {
    const router = new ProviderRouter({ codex: executor, claude: executor }, () => ({ provider: 'codex', model: 'a' }), { loadout });
    await assert.rejects(router.run({ userPrompt: 'go', noTools: true, fastMode: { provider: 'codex', model: 'a' } }), /ECONNRESET/);
  }
  assert.deepEqual(calls, ['a', 'a']);
});
