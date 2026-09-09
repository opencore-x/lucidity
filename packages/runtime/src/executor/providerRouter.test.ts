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
