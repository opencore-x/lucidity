import test from 'node:test';
import assert from 'node:assert/strict';
import type { ConversationSource, WorkspaceCommand } from '@lucidity/shared';
import { parseConversationSources, readConversationSource } from './conversationSources';

const source: ConversationSource = { version: 1, conversationId: 'main:revision', kind: 'steering',
  requestId: 'run', messageId: 'followup', revision: 'a'.repeat(64) };

test('source navigation validates its versioned reference and bounds request count', () => {
  assert.deepEqual(parseConversationSources(JSON.stringify([source])), [source]);
  for (const value of [undefined, '{}', '[{}]', JSON.stringify(Array(9).fill(source)),
    JSON.stringify([{ ...source, version: 2 }])]) assert.deepEqual(parseConversationSources(value), []);
});

test('source reading sends the exact workspace reference and preserves unavailable results', async () => {
  let sent: WorkspaceCommand | undefined;
  const result = await readConversationSource({ repoId: 'repo', workerId: 'worker', source }, () => true, async command => {
    sent = command;
    return { workers: [], sourceResult: { status: 'unavailable', message: 'History was cleared.' } };
  });
  assert.deepEqual(sent, { action: 'overview-source', repoId: 'repo', workerId: 'worker', source });
  assert.deepEqual(result, { status: 'unavailable', message: 'History was cleared.' });
});

test('account or computer changes reject both outgoing requests and late private responses', async () => {
  let scope = false;
  let calls = 0;
  const send = async () => {
    calls++;
    scope = false;
    return { workers: [], sourceResult: { status: 'available' as const, source, role: 'user' as const, text: 'Private original.' } };
  };
  await assert.rejects(readConversationSource({ repoId: 'repo', source }, () => scope, send), /Reconnect/);
  assert.equal(calls, 0);
  scope = true;
  await assert.rejects(readConversationSource({ repoId: 'repo', source }, () => scope, send), /changed/);
  assert.equal(calls, 1);
});

test('older computers give an update explanation instead of an empty source', async () => {
  await assert.rejects(readConversationSource({ repoId: 'repo', source }, () => true,
    async () => ({ workers: [] })), /Update Lucidity/);
});
