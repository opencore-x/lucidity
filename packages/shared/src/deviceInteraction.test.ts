import test from 'node:test';
import assert from 'node:assert/strict';
import { interactiveRoomRequest, passiveRoomRequest } from './deviceInteraction.js';

test('account refresh is passive while login and routing require an interactive command', () => {
  assert.equal(passiveRoomRequest({ kind: 'provider-accounts', command: { action: 'list' } }), true);
  for (const action of ['login', 'route', 'add', 'check', 'remove', 'cancel', 'rename'])
    assert.equal(passiveRoomRequest({ kind: 'provider-accounts', command: { action } }), false);
});

test('reads stay passive and mutations belong to the current computer and revision', () => {
  const presence = { automaticControl: 1 as const, controlRevision: 4, computer: { id: 'mac' } };
  const history = { kind: 'workspaces', command: { action: 'history', open: true } };
  assert.equal(passiveRoomRequest(history), true);
  assert.equal(interactiveRoomRequest(history, presence), history);
  const attachment = { kind: 'attachment-read', command: { attachmentId: 'image', requestId: 'turn', offset: 0, length: 100 } };
  assert.equal(passiveRoomRequest(attachment), true);
  assert.equal(interactiveRoomRequest(attachment, presence), attachment);
  assert.equal(passiveRoomRequest({ kind: 'attachment-delete' }), false);
  assert.equal(passiveRoomRequest({ kind: 'attachment-session' }), true);
  const create = { id: 'request', kind: 'workspaces', command: { action: 'create' } };
  assert.deepEqual(interactiveRoomRequest(create, presence), {
    type: 'client_command', computerId: 'mac', revision: 4, request: create,
  });
  assert.equal(interactiveRoomRequest(create, { computer: { id: 'old' } }), create);
  assert.equal(interactiveRoomRequest(create, null), create);
  assert.equal((interactiveRoomRequest({ kind: 'incident' }, presence) as { claimAttention: boolean }).claimAttention, false);
  assert.equal((interactiveRoomRequest({ kind: 'workspaces', command: { action: 'import' } }, presence) as { claimAttention: boolean }).claimAttention, false);
});
