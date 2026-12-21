import assert from 'node:assert/strict';
import test from 'node:test';
import { spokenCodeReply, submitCodeDictation } from './codeVoiceSubmit';

for (const reason of ['refusal', 'disk failure', 'scope change'] as const) {
  test(`Code dictation retains the original draft on ${reason}`, async () => {
    let scope = 'original';
    const drafts = { original: 'An edit made after recording', other: 'Another conversation' };
    const recovery = new Map<string, string>();
    const error = new Error('Disk full');
    const failures: unknown[] = [];
    await submitCodeDictation('Dictated text', {
      current: () => scope === 'original',
      async submit() {
        if (reason === 'scope change') scope = 'other';
        if (reason === 'disk failure') throw error;
        return false;
      },
      async preserve(text) { recovery.set('original', text); },
      speak() { assert.fail('A failed or refused send must not arm speech'); },
      failed(failure) { failures.push(failure); },
    });
    assert.equal(recovery.get('original'), 'Dictated text');
    assert.equal(recovery.has('other'), false);
    assert.deepEqual(drafts, { original: 'An edit made after recording', other: 'Another conversation' });
    assert.deepEqual(failures, [reason === 'disk failure' ? error : undefined]);
  });
}

test('a durable dictated send speaks only its request, while stale success stays silent', async () => {
  const spoken: string[] = [];
  let current = true;
  const host = {
    current: () => current,
    submit: async () => 'spoken',
    preserve: async () => assert.fail('The outbox owns the accepted dictation'),
    speak: (id: string) => spoken.push(id),
    failed: () => assert.fail('The send succeeded'),
  };
  await submitCodeDictation('Send this', host);
  await submitCodeDictation('Send then leave', { ...host, submit: async () => { current = false; return 'stale'; } });
  assert.deepEqual(spoken, ['spoken']);
  const messages = [
    { id: 'a', requestId: 'spoken', role: 'lucid' as const, text: 'Read this' },
    { id: 'b', requestId: 'typed', role: 'lucid' as const, text: 'Silent' },
    { id: 'c', requestId: 'spoken', observed: true, role: 'lucid' as const, text: 'Also silent' },
  ];
  assert.equal(spokenCodeReply(messages, spoken[0])?.text, 'Read this');
  assert.equal(spokenCodeReply(messages, undefined), undefined);
});
