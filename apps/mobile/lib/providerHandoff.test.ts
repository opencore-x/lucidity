import test from 'node:test';
import assert from 'node:assert/strict';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { handoffTranscript, pendingSwitch, switchFields } from './providerHandoff';

const user = (id: string, text: string): AskMessage => ({ id, role: 'user', text });
const reply = (id: string, text: string, extra: Partial<AskMessage> = {}): AskMessage => ({
  id,
  role: 'lucid',
  text,
  state: 'done',
  ...extra,
});
const switched: AskMessage = {
  id: 'n-1',
  role: 'notice',
  text: 'Continuing with Claude',
  handoff: { to: 'claude', from: 'codex' },
};

test('a switch stays pending until the new provider finishes a turn', () => {
  const before = [user('u-1', 'fix the login'), reply('l-1', '', { state: 'error', note: 'Codex usage limit reached' })];
  assert.equal(pendingSwitch(before), undefined);
  assert.deepEqual(pendingSwitch([...before, switched]), { to: 'claude', from: 'codex' });
  assert.deepEqual(pendingSwitch([...before, switched, user('u-2', 'retry'), reply('l-2', '', { state: 'streaming' })]), {
    to: 'claude',
    from: 'codex',
  });
  assert.equal(pendingSwitch([...before, switched, user('u-2', 'retry'), reply('l-2', 'fixed')]), undefined);
  // A later notice (Solo/Squad) is its own new thread.
  assert.equal(pendingSwitch([...before, switched, { id: 'n-2', role: 'notice', text: 'Switched to Squad' }]), undefined);
});

test('the transcript keeps the words and summarises tools and changes, never the diff', () => {
  const diff = 'diff --git a/src/login.ts b/src/login.ts\n+secret line\ndiff --git a/src/api.ts b/src/api.ts\n+more';
  const text = handoffTranscript([
    user('u-1', 'fix the login'),
    reply('l-1', 'Fixed the redirect.', {
      tools: [{ name: 'Shell', afterChars: 0 }, { name: 'Shell', afterChars: 0 }, { name: 'Edit', afterChars: 0 }],
      diff,
      mode: 'in-place',
    }),
    user('u-2', 'now the tests'),
    reply('l-2', '', { state: 'error', note: 'Codex usage limit reached' }),
    switched,
    user('u-3', 'not part of it'),
  ]);
  assert.match(text, /^User:\nfix the login/);
  assert.match(text, /Fixed the redirect\./);
  assert.match(text, /\(Tools used: Shell ×2, Edit\)/);
  assert.match(text, /\(Changed, left uncommitted in the checkout: src\/login\.ts, src\/api\.ts\)/);
  assert.match(text, /\(This turn failed: Codex usage limit reached\)/);
  assert.doesNotMatch(text, /secret line/);
  assert.doesNotMatch(text, /not part of it/);
});

test('a long conversation keeps its most recent messages and says what it left out', () => {
  const messages = Array.from({ length: 40 }, (_, i) => user(`u-${i}`, `message ${i} ${'x'.repeat(90)}`));
  const text = handoffTranscript(messages, 1000);
  assert.ok(text.length <= 1000);
  assert.match(text, /^\[\d+ earlier messages left out\]/);
  assert.match(text, /message 39/);
  assert.doesNotMatch(text, /message 0 /);
});

test('a provider switch retains the Fast-mode context so completed actions are not repeated', () => {
  const text = handoffTranscript([
    { ...user('u-1', 'research hotels'), handoffContext: 'Completed actions have already happened; do not repeat them. Created Trip, task trip-id.' },
    reply('l-1', '', { state: 'error', note: 'Provider unavailable' }),
    switched,
  ]);
  assert.match(text, /do not repeat them/);
  assert.match(text, /Created Trip, task trip-id/);
  assert.match(text, /research hotels/);
});

test('only the first turn after a switch carries the conversation', () => {
  const messages = [user('u-1', 'plan the release'), reply('l-1', 'Here is the plan.'), switched];
  const first = switchFields(messages, { to: 'claude', from: 'codex' }, false);
  assert.equal(first.provider, 'claude');
  assert.equal(first.handoff?.from, 'codex');
  assert.match(first.handoff!.transcript, /Here is the plan\./);
  assert.deepEqual(switchFields(messages, { to: 'claude', from: 'codex' }, true), { provider: 'claude' });
  // Nothing earlier to carry: just start on the new provider.
  assert.deepEqual(switchFields([switched], { to: 'claude', from: 'codex' }, false), { provider: 'claude' });
});
