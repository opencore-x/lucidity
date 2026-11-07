import test from 'node:test';
import assert from 'node:assert/strict';
import { observerMaySend } from './observerRequests.js';

test('observers can retrieve a workspace without changing it', () => {
  for (const action of ['list', 'history', 'settings', 'model-settings', 'overview-source'])
    assert.equal(observerMaySend({ kind: 'workspaces', command: { action } }), true, action);
  for (const action of ['create', 'archive', 'restore', 'import', 'clear-history', 'continue-run',
    'save-settings', 'setup', 'delete', 'overview', 'save-model-settings'])
    assert.equal(observerMaySend({ kind: 'workspaces', command: { action } }), false, action);
});

test('malformed and unknown observer requests fail closed', () => {
  for (const request of [null, [], 1, 'list', {}, { kind: 'workspaces' },
    { kind: 'workspaces', command: null }, { kind: 'workspaces', command: 'history' },
    { kind: 'workspaces', command: { action: ['history'] } },
    { kind: 'workspaces', command: { action: 'future-mutation' } },
    { kind: 'code' }, { kind: 'permission' }, { kind: 'cancel' }])
    assert.equal(observerMaySend(request), false, JSON.stringify(request));
});
