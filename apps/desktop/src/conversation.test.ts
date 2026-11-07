import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceRun } from '@lucidity/shared';
import { conversationView, mergeRun } from './conversation.js';

const first = '01900000-0000-7000-8000-000000000001', second = '01900000-0000-7000-8000-000000000002';
const run = (frames: WorkspaceRun['frames'], terminated = false): WorkspaceRun => ({ requestId: first, prompt: 'Started on mobile', frames, terminated });

test('history arriving after live output cannot duplicate or rewind the reply', () => {
  const live = run([{ seq: 1, type: 'accepted' }, { seq: 2, type: 'delta', text: 'Hello' }, { seq: 3, type: 'delta', text: ' desktop' }]);
  const oldHistory = run(live.frames.slice(0, 2));
  const merged = mergeRun(live, oldHistory);
  assert.equal(conversationView('workspace', [merged]).messages.at(-1)?.text, 'Hello desktop');
  assert.deepEqual(mergeRun(merged, oldHistory), merged);
  const finished = mergeRun(merged, run([{ seq: 4, type: 'done', text: 'Finished', sessionId: 'saved-session' }], true));
  const view = conversationView('workspace', [finished]);
  assert.equal(view.status, 'idle');
  assert.equal(view.resume, 'saved-session');
  assert.equal(view.messages.at(-1)?.text, 'Finished');
});

test('pending approvals and held follow-ups survive history restoration without executing', () => {
  const active = run([{ seq: 1, type: 'approval_request', id: 'approval', toolName: 'Bash', toolInput: { command: 'build' } }]);
  const queued = { ...run([{ seq: 1, type: 'queue_state', state: 'queued', blockedBy: first }]), requestId: second, prompt: 'Then test' };
  let view = conversationView('workspace', [queued, active]);
  assert.equal(view.status, 'needs-approval');
  assert.equal(view.activeId, first);
  assert.equal(view.approvals[0]?.workspaceId, 'workspace');
  assert.equal(view.queue[0]?.text, 'Then test');
  assert.equal(view.queuePaused, true);
  view = conversationView('workspace', [mergeRun(active, run([{ seq: 2, type: 'approval_resolved', id: 'approval' },
    { seq: 3, type: 'error', code: 'interrupted_unknown', message: 'Review the interrupted work' }], true)), queued]);
  assert.equal(view.approvals.length, 0);
  assert.equal(view.reviewRequestId, first);
  assert.equal(view.queuePaused, true);
  assert.ok(view.messages.some((message) => message.text === 'Review the interrupted work'));
  const continued = { ...mergeRun(active, run([{ seq: 2, type: 'error', code: 'interrupted_unknown' }], true)), reviewedContinuationId: second };
  assert.equal(conversationView('workspace', [continued]).reviewRequestId, undefined);
});

test('provider identity comes from the saved session and queue cancellation removes only its prompt', () => {
  const session = `lucidity-session:${Buffer.from(JSON.stringify({ provider: 'codex', id: 'thread' })).toString('base64url')}`;
  const completed = run([{ seq: 1, type: 'done', text: 'Answer', sessionId: session }], true);
  const removed = { ...run([{ seq: 1, type: 'cancelled', queueAction: 'cancel' }], true), requestId: second, prompt: 'Removed' };
  const view = conversationView('workspace', [completed, removed]);
  assert.equal(view.messages.find((message) => message.role === 'assistant')?.provider, 'codex');
  assert.equal(view.messages.some((message) => message.text === 'Removed'), false);
  assert.ok(view.messages.every((message) => Number.isFinite(message.at)));
});
