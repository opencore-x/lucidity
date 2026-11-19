import test from 'node:test';
import assert from 'node:assert/strict';
import { interactiveRoomRequest, passiveRoomRequest } from './deviceInteraction.js';

test('reads stay passive and mutations belong to the current computer and revision', () => {
  const presence = { automaticControl: 1 as const, controlRevision: 4, computer: { id: 'mac' } };
  const history = { kind: 'workspaces', command: { action: 'history', open: true } };
  assert.equal(passiveRoomRequest(history), true);
  assert.equal(interactiveRoomRequest(history, presence), history);
  const create = { id: 'request', kind: 'workspaces', command: { action: 'create' } };
  assert.deepEqual(interactiveRoomRequest(create, presence), {
    type: 'client_command', computerId: 'mac', revision: 4, request: create,
  });
  assert.equal(interactiveRoomRequest(create, { computer: { id: 'old' } }), create);
  assert.equal(interactiveRoomRequest(create, null), create);
  assert.equal((interactiveRoomRequest({ kind: 'incident' }, presence) as { claimAttention: boolean }).claimAttention, false);
  assert.equal((interactiveRoomRequest({ kind: 'workspaces', command: { action: 'import' } }, presence) as { claimAttention: boolean }).claimAttention, false);
});
