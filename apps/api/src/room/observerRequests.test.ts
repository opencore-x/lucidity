import test from 'node:test';
import assert from 'node:assert/strict';
import { observerMaySend } from './observerRequests.js';

test('observers can list AI profiles but cannot authorize login or change routing', () => {
  assert.equal(observerMaySend({ kind: 'account-usage' }), true);
  assert.equal(observerMaySend({ kind: 'provider-accounts', command: { action: 'list' } }), true);
  for (const action of ['add', 'rename', 'remove', 'check', 'login', 'cancel', 'route', 'routeExclusive'])
    assert.equal(observerMaySend({ kind: 'provider-accounts', command: { action } }), false);
});

test('observers can retrieve a workspace without changing it', () => {
  for (const action of ['list', 'history', 'settings', 'model-settings', 'overview-source', 'message-image', 'pasted-text'])
    assert.equal(observerMaySend({ kind: 'workspaces', command: { action } }), true, action);
  for (const action of ['create', 'archive', 'restore', 'import', 'clear-history', 'continue-run',
    'save-settings', 'setup', 'delete', 'overview', 'save-model-settings', 'desktop-import', 'desktop-import-list'])
    assert.equal(observerMaySend({ kind: 'workspaces', command: { action } }), false, action);
});

test('observers may read attachments of retained turns but never delete them', () => {
  assert.equal(observerMaySend({ kind: 'attachment-read', command: { attachmentId: 'a', requestId: 'r', offset: 0, length: 1 } }), true);
  assert.equal(observerMaySend({ kind: 'attachment-peer' }), true);
  assert.equal(observerMaySend({ kind: 'attachment-session' }), true, 'an observing desktop may still read locally');
  assert.equal(observerMaySend({ kind: 'attachment-delete', command: { attachmentId: 'a', requestId: 'r' } }), false);
  assert.equal(observerMaySend({ kind: 'file-upload', command: { action: 'start' } }), false);
});

test('malformed and unknown observer requests fail closed', () => {
  for (const request of [null, [], 1, 'list', {}, { kind: 'workspaces' },
    { kind: 'workspaces', command: null }, { kind: 'workspaces', command: 'history' },
    { kind: 'workspaces', command: { action: ['history'] } },
    { kind: 'workspaces', command: { action: 'future-mutation' } },
    { kind: 'code' }, { kind: 'permission' }, { kind: 'cancel' }])
    assert.equal(observerMaySend(request), false, JSON.stringify(request));
});

test('observing editor files and terminal output never starts a shell or changes a file', () => {
  for (const action of ['info', 'files', 'read', 'search', 'changes', 'diff', 'terminalRead', 'shellList'])
    assert.equal(observerMaySend({ kind: 'workspace-io', command: { operation: { action } } }), true, action);
  for (const action of ['save', 'createFile', 'renameFile', 'deleteFile', 'restoreFile', 'commit', 'push', 'pullRequest',
    'runSettings', 'terminalOpen', 'terminalWrite', 'terminalResize', 'terminalRestart', 'run', 'stopRun', 'shellStart', 'shellStop', 'unknown'])
    assert.equal(observerMaySend({ kind: 'workspace-io', command: { operation: { action } } }), false, action);
});

test('delivery receipt lookup is a read-only observer action', () => {
  assert.equal(observerMaySend({ kind: 'workspaces', command: { action: 'delivery-status' } }), true);
});

test('observers can search saved conversation text without taking control', () => {
  assert.equal(observerMaySend({ kind: 'workspaces', command: { action: 'conversation-search' } }), true);
});
