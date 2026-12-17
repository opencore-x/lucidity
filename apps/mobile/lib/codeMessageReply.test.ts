import assert from 'node:assert/strict';
import test from 'node:test';
import type { ConversationSource, WorkspaceCommand, WorkspaceRun } from '@lucidity/shared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { codeReplyMessageId, codeReplyProblem, quoteCodeSelection, readCodeMessage, replyExcerpt, type CodeReplyDraft } from './codeMessageReply';
import { anchorSteering, canSteerQueued, transcriptMessages } from './chat-transcript';
import { workerHistory } from './workerHistory';
import { outboxRows } from './outbox';
import { takeQueuedDraft } from './queued-message-edit';

const scope = { account: 'account', computer: 'computer', repoId: 'repo', revision: '2' };
const source: ConversationSource = {
  version: 1, conversationId: 'conversation', kind: 'reply', messageId: 'old-answer',
  revision: 'a'.repeat(64),
};
const tag: CodeReplyDraft = { scope, source, messageId: 'old:reply', role: 'assistant', excerpt: 'An earlier answer' };

test('selected-text Reply quotes only the selection without duplicating a restored quote', () => {
  assert.equal(quoteCodeSelection('Keep my draft'), 'Keep my draft');
  const selection = 'retry once\n  git status 🧪';
  const payload = '> retry once\n>   git status 🧪\n\nKeep my draft';
  assert.equal(quoteCodeSelection('Keep my draft', selection), payload);
  assert.equal(quoteCodeSelection(payload, selection), payload);
});

test('message lookup uses canonical Main and worktree targets, and rejects a scope change mid-read', async () => {
  const commands: WorkspaceCommand[] = [];
  const send = async (command: WorkspaceCommand) => {
    commands.push(command);
    return { workers: [], sourceResult: { status: 'available' as const, role: 'assistant' as const, text: 'Original', source } };
  };
  assert.equal((await readCodeMessage(scope, { messageId: tag.messageId }, () => true, send)).status, 'available');
  const workerId = '01900000-0000-7000-8000-000000000001';
  assert.equal((await readCodeMessage({ ...scope, workerId }, { source }, () => true, send)).status, 'available');
  assert.deepEqual(commands, [
    { action: 'message-source', repoId: 'repo', checkout: true, messageId: 'old:reply' },
    { action: 'message-source', repoId: 'repo', workerId, source },
  ]);
  let same = true;
  await assert.rejects(readCodeMessage(scope, { source }, () => same, command => { same = false; return send(command); }), /Reconnect/);
  await assert.rejects(readCodeMessage(scope, { source }, () => true, async () => ({ workers: [] })), /Update Lucidity/);
});

test('references stay bound to their account, computer, repository, worktree and revision', () => {
  assert.equal(codeReplyProblem(tag, scope, 'Explain this', true), undefined);
  for (const change of [{ account: 'other' }, { computer: 'other' }, { repoId: 'other' }, { workerId: 'other' }, { revision: '3' }])
    assert.match(codeReplyProblem(tag, { ...scope, ...change }, 'Explain this', true)!, /another conversation/);
  assert.match(codeReplyProblem(tag, scope, ' ! pwd', true)!, /before running a command/);
  assert.match(codeReplyProblem(tag, scope, '/review', true)!, /before running a command/);
  assert.match(codeReplyProblem(tag, scope, 'Explain', false)!, /Update or reconnect/);
  assert.match(codeReplyProblem({ ...tag, source: undefined }, scope, 'Explain', true)!, /Wait for the original/);
  assert.equal(codeReplyProblem(undefined, scope, '!pwd', false), undefined);
  assert.equal(replyExcerpt('  An\nolder   answer  '), 'An older answer');
});

test('older projected, legacy and split messages map to the saved IDs', () => {
  const run: WorkspaceRun = {
    requestId: 'saved', prompt: 'Prompt', terminated: true,
    replyTo: source, frames: [{ type: 'done', seq: 2, text: 'Answer' }],
  };
  const history = workerHistory({ workers: [], runs: [run], legacyMessages: [{ id: 'legacy', role: 'user', text: 'Earlier' }] }, []);
  assert.deepEqual(history.map(message => codeReplyMessageId(message, history)), ['legacy', 'saved:user', 'saved:reply']);
  assert.deepEqual(history[1]?.replyTo, source);
  const active: AskMessage = { id: 'local-reply', role: 'lucid', state: 'streaming', requestId: 'run', text: 'Before' };
  const directive = anchorSteering({ id: 'local-prompt', role: 'user', requestId: 'steer', text: 'Continue' }, active);
  const settled: AskMessage = { ...active, state: 'done', text: 'Answer' };
  const split = transcriptMessages([settled, directive]);
  assert.deepEqual(split.map(message => codeReplyMessageId(message, [settled, directive])), ['run:before:steer', 'steer:user', 'run:reply']);
  assert.equal(codeReplyMessageId(active, [active]), undefined);
});

test('outbox rows retain the reference and tagged computer turns cannot be converted to steering or withdrawn into a bare draft', async () => {
  const rows = outboxRows([{ id: 'saved', key: 'code:repo', computerId: 'computer', text: 'Explain', codeReply: tag, createdAt: 1 }], {}, []);
  assert.deepEqual(rows[0]?.codeReply, tag);
  assert.deepEqual(rows[0]?.replyTo, source);
  const turns: AskMessage[] = [{ id: 'my-prompt', role: 'user', text: 'Explain', replyTo: source },
    { id: 'queued', role: 'lucid', text: '', state: 'queued' }];
  assert.equal(canSteerQueued(turns, 'queued'), false);
  await assert.rejects(takeQueuedDraft({
    id: 'queued', messages: turns, readImage: async () => assert.fail(), assertDraftAvailable() {},
    cancel: async () => assert.fail('A tagged turn must remain in the queue'),
  }), /Keep the reference/);
});
