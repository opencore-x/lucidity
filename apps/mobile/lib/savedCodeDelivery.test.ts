import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { freezeCodeSend } from '@lucidity/shared';
import type { VerifiedCodeWriteProvider } from '@lucidity/shared/client-code-writes';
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

test('a verified mobile record never downgrades or sends after its saved body or device changes', async () => {
  const workerId = '01900000-0000-7000-8000-000000000100';
  const request = makeMobileCodeRequest({ id, workerId, repoId: 'repo', prompt: draft.text, revision: '7' });
  const scope = { accountId: 'account', computerId: draft.computerId, deviceId: 'phone', protocol: 1 };
  const frozen = freezeCodeSend(scope, request, body => createHash('sha256').update(body).digest('hex'));
  const never = () => assert.fail('cannot read or send on a changed scope');
  const saved = { ...draft, key: `worker:${workerId}`, sent: { wire: request, frozen } };
  const host = { assertCurrent() {}, save: never, receipt: never, send: never, recover: never };
  await assert.rejects(recoverOrSendCode(saved, request, '7', host), OutboxRejected);
  const provider: VerifiedCodeWriteProvider = { scope: () => scope, grant: never };
  const verified = { provider: () => provider, target: () => scope };
  await assert.rejects(recoverOrSendCode(saved, { ...request, prompt: 'Edited text' }, '7', { ...host, verified }), OutboxRejected);
  const replacement = { ...provider, scope: () => ({ ...scope, deviceId: 'replacement' }) };
  await assert.rejects(recoverOrSendCode(saved, request, '7', {
    ...host, verified: { ...verified, provider: () => replacement },
  }), OutboxRejected);
});
