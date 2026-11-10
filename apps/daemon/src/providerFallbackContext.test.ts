import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { encodeSession, ProviderRouter, type AgentExecutor } from '@lucidity/runtime';
import type { HarnessRequest } from '@lucidity/shared';
import { RuntimeStore } from './runtimeStore.js';
import { providerFallbackContext } from './providerFallbackContext.js';

function fixture(t: { after(fn: () => void): void }) {
  const dir = mkdtempSync(join(tmpdir(), 'lucid-fallback-'));
  const store = new RuntimeStore(join(dir, 'runtime.sqlite'));
  t.after(() => { store.close(); rmSync(dir, { recursive: true, force: true }); });
  const save = (request: HarnessRequest, sessionId: string, text: string) => {
    store.accept(request);
    store.append(request.id, { type: 'done', sessionId, text });
  };
  return { store, save };
}
const claude = encodeSession({ provider: 'claude', id: 'thread-a', model: 'haiku' });
const codex = encodeSession({ provider: 'codex', id: 'thread-b' });

test('handoff follows session changes without importing unrelated Ask conversations or the current prompt', t => {
  const { store, save } = fixture(t);
  save({ senderKind: 'human', kind: 'ask', id: 'one', prompt: 'Keep the result short.' }, claude, 'Understood.');
  save({ senderKind: 'human', kind: 'ask', id: 'unrelated', prompt: 'Private unrelated conversation' }, 'other-thread', 'Unrelated reply');
  save({ senderKind: 'human', kind: 'ask', id: 'two', prompt: 'Draft it.', resume: claude }, codex, 'The draft.');
  store.accept({ senderKind: 'human', kind: 'ask', id: 'three', prompt: 'Revise the draft.', resume: codex });
  const text = providerFallbackContext(store, { requestId: 'three', resume: codex, userPrompt: 'Current prompt' })!;
  assert.match(text, /Keep the result short/);
  assert.match(text, /The draft/);
  assert.doesNotMatch(text, /Private unrelated|Unrelated reply|Revise the draft|Current prompt/);
});

test('coding handoff carries accepted corrections and stays within the worktree', t => {
  const { store, save } = fixture(t);
  save({ senderKind: 'human', kind: 'code', id: 'one', repoId: 'repo', workerId: 'a', prompt: 'Fix the composer.' }, claude, 'Fixed the composer.');
  store.set('overview-steering', 'one', { change: 'Do not push.' });
  save({ senderKind: 'human', kind: 'code', id: 'other', repoId: 'repo', workerId: 'b', prompt: 'Other workspace' }, claude, 'Other changes');
  store.accept({ senderKind: 'human', kind: 'code', id: 'two', repoId: 'repo', workerId: 'a', prompt: 'Review it.', resume: claude });
  const text = providerFallbackContext(store, { requestId: 'two', resume: claude, userPrompt: 'Review it.' })!;
  assert.match(text, /Do not push/);
  assert.match(text, /Fixed the composer/);
  assert.doesNotMatch(text, /Other workspace|Other changes/);
});

test('missing or partial native history does not silently create a memoryless replacement', t => {
  const { store, save } = fixture(t);
  save({ senderKind: 'human', kind: 'ask', id: 'one', prompt: 'Continue imported history', resume: 'missing-native-history' }, claude, 'Partial');
  store.accept({ senderKind: 'human', kind: 'ask', id: 'two', prompt: 'Continue', resume: claude });
  assert.equal(providerFallbackContext(store, { requestId: 'two', resume: claude, userPrompt: 'Continue' }), undefined);
  assert.equal(providerFallbackContext(store, { requestId: 'not-recorded', resume: claude, userPrompt: 'Continue' }), undefined);
  assert.equal(providerFallbackContext(store, { requestId: 'two', resume: 'wrong-thread', userPrompt: 'Continue' }), undefined);
});

test('a rejected resumed request automatically continues on Codex with its recorded context', async t => {
  const { store, save } = fixture(t);
  save({ senderKind: 'human', kind: 'ask', id: 'one', prompt: 'Keep the original requirement.' }, claude, 'Saved requirement.');
  store.accept({ senderKind: 'human', kind: 'ask', id: 'two', prompt: 'Continue', resume: claude });
  const primary: AgentExecutor = { name: 'claude', async run() { throw new Error('Expected streaming'); },
    async *runStream() { throw new Error('Claude needs subscription authentication.'); } };
  const alternate: AgentExecutor = { name: 'codex', async run() { throw new Error('Expected streaming'); },
    async *runStream(input) {
      assert.equal(input.resume, undefined);
      assert.equal(input.model, undefined);
      assert.match(input.userPrompt, /Keep the original requirement/);
      assert.match(input.userPrompt, /Current request:\nContinue/);
      yield { type: 'done', text: 'Continued', sessionId: 'thread-b' };
    } };
  const router = new ProviderRouter({ claude: primary, codex: alternate }, () => ({ provider: 'claude', model: 'haiku' }),
    { fallbackContext: input => providerFallbackContext(store, input) });
  const result = await router.run({ requestId: 'two', resume: claude, userPrompt: 'Continue' });
  assert.equal(result.text, 'Continued');
  assert.equal(result.sessionId, codex);
});

test('buffered Ask replies and failed attempts remain in the carried history', t => {
  const { store } = fixture(t);
  store.accept({ senderKind: 'human', kind: 'ask', id: 'one', prompt: 'Original requirement' });
  store.append('one', { kind: 'ask', sessionId: claude, text: 'Buffered answer' });
  store.accept({ senderKind: 'human', kind: 'ask', id: 'two', prompt: 'A failed attempt', resume: claude });
  store.append('two', { type: 'error', message: 'Usage limit reached' });
  store.accept({ senderKind: 'human', kind: 'ask', id: 'three', prompt: 'Continue', resume: claude });
  const context = providerFallbackContext(store, { requestId: 'three', resume: claude, userPrompt: 'Continue' })!;
  assert.match(context, /Buffered answer/);
  assert.match(context, /A failed attempt/);
  assert.match(context, /incomplete/);
});
