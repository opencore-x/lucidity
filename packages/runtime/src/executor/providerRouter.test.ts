import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ProviderRouter,
  encodeSession,
  decodeSession,
} from './providerRouter.js';
import type { AgentExecutor, ExecutorRunInput } from './types.js';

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
