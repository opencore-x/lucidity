import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { deliverFrozenCode, freezeCodeSend, type CodeSendReply, type CodeSendRoute } from './verifiedCodeDelivery.js';

const scope = { accountId: 'account', computerId: 'computer', protocol: 1, deviceId: 'device' };
const frozen = freezeCodeSend(scope, { id: '01900000-0000-7000-8000-000000000001', kind: 'code', repoId: 'repo',
  workerId: '01900000-0000-7000-8000-000000000002', prompt: 'Original draft', queue: true, stream: true,
  expectedConversationRevision: '0' }, body => createHash('sha256').update(body).digest('hex'));
const current = () => ({ scope, repoId: frozen.repoId, workerId: frozen.workerId, revision: '0' });
const unavailable = { state: 'unavailable' } as const;
const missing = { state: 'receipt', value: { state: 'missing', requestId: frozen.id, revision: '0' } } as const;
const accepted = { state: 'receipt', value: { state: 'accepted', requestId: frozen.id, revision: '0', requestDigest: frozen.digest } } as const;
const denied = { state: 'denied', reason: 'Controller changed.' } as const;

test('save precedes the first send and only an explicit scoped missing receipt permits the next route to resend', async () => {
  const trace: string[] = [];
  const local: CodeSendRoute = { kind: 'same-host', receipt: async () => assert.fail(), send: async input => {
    trace.push('local send');
    assert.equal(input.body, frozen.body);
    return unavailable;
  } };
  const lan: CodeSendRoute = { kind: 'lan', receipt: async input => {
    assert.equal(input.body, frozen.body);
    trace.push('LAN receipt');
    return missing;
  }, send: async input => {
    assert.equal(input, frozen);
    trace.push('LAN send');
    return accepted;
  } };
  const result = await deliverFrozenCode(frozen, { current, recovering: false, routes: [lan, local],
    save: async input => { assert.equal(input, frozen); trace.push('saved'); } });
  assert.deepEqual(result, accepted);
  assert.deepEqual(trace, ['saved', 'local send', 'LAN receipt', 'LAN send']);
});

test('an explicit denial, mismatched receipt or scope change cannot send on a fallback', async () => {
  const never = async () => assert.fail('must not send');
  const next = (receipt: CodeSendReply): CodeSendRoute => ({ kind: 'relay', receipt: async () => receipt, send: never });
  const store = { current, save: async () => {}, recovering: true };
  for (const [reply, state] of [[denied, 'denied'],
    [{ ...missing, value: { ...missing.value, revision: 'another' } }, 'review'],
    [{ ...accepted, value: { ...accepted.value, requestDigest: 'different' } }, 'review'],
    [{ ...missing, value: { ...missing.value, state: 'unavailable' } }, 'review']] as const) {
    assert.equal((await deliverFrozenCode(frozen, { ...store, routes: [next(reply)] })).state, state);
  }
  assert.deepEqual(await deliverFrozenCode(frozen, { ...store, recovering: false, routes: [
    { kind: 'same-host', receipt: never, send: async () => denied }, next(missing),
  ] }), denied);
  let workerId = frozen.workerId;
  assert.equal((await deliverFrozenCode(frozen, { ...store, current: () => ({ ...current(), workerId }), routes: [{
    ...next(missing), receipt: async () => { workerId = 'different'; return missing; },
  }] })).state, 'review');
});
