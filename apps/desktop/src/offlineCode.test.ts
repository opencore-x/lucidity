import assert from 'node:assert/strict';
import { test } from 'node:test';
import { codeComposerNotice, computerOwnsWorkspace, offlineCodeKey, readCodeSnapshot, savedCodeSnapshot } from './offlineCode.js';
import type { Snapshot, Workspace } from './protocol.js';

const identity = JSON.stringify(['owner', 'computer']);
const id = 'remote:' + Buffer.from(JSON.stringify([identity, 'owner/repo', 'checkout'])).toString('base64url');
const workspace: Workspace = {
  id, name: 'Example', path: '/local/private', repoPath: '/local', branch: 'main', baseBranch: 'main', baseSha: 'a',
  isolated: false, provider: 'codex', permissionMode: 'auto', model: 'model', runCommand: 'npm start',
  sessions: { codex: 'provider-session' }, queuePaused: false, queue: [{ id: 'pending', text: 'queued work' }], status: 'idle',
  canSend: true, writable: true, messages: [
    { id: 'saved', role: 'assistant', text: 'Saved history', images: [{ index: 0, requestId: 'r', dataUrl: 'inline data' }] },
    { id: 'unsent', role: 'user', text: 'Pending', delivery: { id: 'd', label: 'Sending', retryable: false } },
    { id: 'live', role: 'assistant', text: 'Still streaming', live: true },
  ],
};
const snapshot: Snapshot = { version: 1, workReady: true, workspaces: [workspace], activeId: id, approvals: [] };

test('offline history stores settled text only with all command and delivery actions disabled', () => {
  const serialized = savedCodeSnapshot(snapshot)!;
  assert.doesNotMatch(serialized, /provider-session|queued work|inline data|Pending|Still streaming|\/local/);
  const saved = readCodeSnapshot(offlineCodeKey('owner', 'computer'), { getItem: () => serialized });
  assert.equal(saved?.workspaces[0].messages[0].text, 'Saved history');
  assert.equal(saved?.workspaces[0].canSend, false);
  assert.equal(saved?.workspaces[0].canQueue, false);
  assert.equal(savedCodeSnapshot({ ...snapshot, restoringWorkspaces: true }), undefined);
});

test('offline history and drafts refer to the same account and computer identity', () => {
  assert.equal(computerOwnsWorkspace(id, 'owner', 'computer'), true);
  assert.equal(computerOwnsWorkspace(id, 'somebody-else', 'computer'), false);
  assert.equal(computerOwnsWorkspace(id, 'owner', 'another-computer'), false);
  assert.notEqual(offlineCodeKey('owner', 'computer'), offlineCodeKey('owner', 'another-computer'));
});

test('offline storage bounds large transcripts and keeps the newest text of the selected conversation', () => {
  const messages = Array.from({ length: 80 }, (_, index) => ({ id: `m${index}`, role: 'assistant' as const, text: '"'.repeat(16_000) }));
  const expanded = { ...workspace, messages };
  const stored = savedCodeSnapshot({ ...snapshot, workspaces: [{ ...expanded, id: 'other' }, expanded] })!;
  assert.ok(stored.length <= 750_000);
  const cached = readCodeSnapshot('fixture', { getItem: () => stored });
  assert.equal(cached?.workspaces[0].id, id);
  assert.equal(cached?.workspaces[0].messages.at(-1)?.id, 'm79');
  assert.ok(cached!.workspaces[0].messages.length < 80);
});

test('brief offline interruptions stay quiet and queue availability is represented accurately', () => {
  const offline = 'Your computer is offline.';
  assert.equal(codeComposerNotice(offline, true, false, false), undefined);
  assert.equal(codeComposerNotice(offline, true, true, false), 'Reconnect to send.');
  assert.match(codeComposerNotice(offline, true, true, true) ?? '', /Messages send when it is back/);
  assert.equal(codeComposerNotice('Checking the previous send', true, false, false), 'Checking the previous send');
});
