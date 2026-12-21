import test from 'node:test';
import assert from 'node:assert/strict';
import { OutboxRejected, type OutboxItem } from './outbox';
import { makeMobileCodeRequest } from './roomClient';
import { recoverOrSendCode } from './savedCodeDelivery';

const id = '01900000-0000-7000-8000-000000000099';
const wire = makeMobileCodeRequest({ id, repoId: 'repo', prompt: 'Saved draft', mode: 'in-place', revision: '7' });
const draft: OutboxItem = { id, key: 'code:repo', computerId: 'fixture', text: 'Saved draft', createdAt: 0 };

test('attempted Main drafts need the original wire and its explicit revision before receipt or resend', async () => {
  const cases: NonNullable<OutboxItem['sent']>[] = [
    { mode: 'in-place' },
    { wire: { ...wire, expectedConversationRevision: undefined } },
    { wire: { ...wire, expectedConversationRevision: '6' } },
    { wire: { ...wire, repoId: 'another-repo' } },
    { wire: { ...wire, prompt: undefined } as unknown as typeof wire },
  ];
  const unexpected = () => assert.fail('An ambiguous item cannot use the room or change the outbox');
  for (const sent of cases) {
    await assert.rejects(recoverOrSendCode({ ...draft, sent }, wire, '7', {
      assertCurrent() {}, save: unexpected, receipt: unexpected, send: unexpected, recover: unexpected,
    }), OutboxRejected);
  }
});

test('a malformed or mismatched delivery receipt produces a permanent review outcome', async () => {
  const unexpected = () => assert.fail('A receipt with another request ID cannot settle or resend work');
  await assert.rejects(recoverOrSendCode({ ...draft, sent: { wire } }, wire, '7', {
    assertCurrent() {}, save: unexpected, send: unexpected, recover: unexpected,
    receipt: async () => ({ state: 'missing', requestId: '01900000-0000-7000-8000-000000000098', revision: '7' }),
  }), OutboxRejected);
});
