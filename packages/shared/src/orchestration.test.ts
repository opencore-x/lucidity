import assert from 'node:assert/strict';
import test from 'node:test';
import { HarnessRequestSchema, HarnessResponseSchema } from './schemas/harness.js';
import { passiveRoomRequest } from './deviceInteraction.js';

test('mode changes require control and the relay only accepts human-selectable roles', () => {
  const id = '01900000-0000-7000-8000-000000000001';
  const command = { action: 'set-orchestration-mode', repoId: 'repo', checkout: true, revision: '0', orchestrationMode: 'direct' };
  const request = { id, kind: 'workspaces', command };
  assert.equal(passiveRoomRequest(request), false);
  assert.deepEqual(HarnessRequestSchema.parse(request), { ...request, senderKind: 'human' });
  assert.equal(HarnessRequestSchema.safeParse({ ...request, command: { ...command, orchestrationMode: 'worker' } }).success, false);
  const orchestration = [{ repoId: 'repo', mode: 'orchestrator' }, { repoId: 'repo', workerId: id, mode: 'worker' }];
  const response = { requestId: id, kind: 'workspaces', snapshot: { workers: [], orchestration } };
  assert.deepEqual(HarnessResponseSchema.parse(response), response);
});
