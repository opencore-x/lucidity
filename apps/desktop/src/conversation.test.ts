import test from 'node:test';
import assert from 'node:assert/strict';
import type { WorkspaceRun } from '@lucidity/shared';
import { conversationView, createConversationProjector, insertConversationOverlays, liveTranscriptActivity, mergeHistoryOrder, mergeRun, type ConversationRun } from './conversation.js';
import { visibleQueue } from './queueOrder.js';
import { orbStateForTurn, toolLineLabel } from '@lucidity/shared/chat-activity';

test('a linked completion adds a single transcript reply without changing queue state', () => {
  const text = 'Worker · Reply received\n\nChecked.';
  const report = { requestId: '01900000-0000-7000-8000-000000000008', prompt: '', frames: [{ type: 'done', seq: 1, text }], terminated: true,
    linkedCompletion: { handoffId: '01900000-0000-7000-8000-000000000007' } };
  const view = conversationView('source', [mergeRun(report, report)]);
  assert.deepEqual(view.messages.map(({ role, text }) => ({ role, text })), [{ role: 'assistant', text }]);
  assert.deepEqual(view.messages[0]?.agentReport, { label: 'Worker · Reply received', body: 'Checked.' });
  const ordinary = conversationView('source', [{ ...report, linkedCompletion: undefined }]);
  assert.equal(ordinary.messages[0]?.agentReport, undefined);
  assert.equal(view.status, 'idle');
  assert.deepEqual(view.queue, []);
});

const first = '01900000-0000-7000-8000-000000000001', second = '01900000-0000-7000-8000-000000000002';
const run = (frames: WorkspaceRun['frames'], terminated = false): WorkspaceRun => ({ requestId: first, prompt: 'Started on mobile', frames, terminated });

test('the generated transcript notice and exact report replays stay hidden', () => {
  const reportId = '01900000-0000-7000-8000-000000000008';
  const replayId = '01900000-0000-7000-8000-000000000009';
  const worker = 'Review "Build"';
  for (const [notice, outcome] of [
    ['Another agent replied', 'Reply received'],
    ['A request to another agent was cancelled', 'Cancelled'],
    ['Another agent could not finish', 'Could not finish'],
  ]) {
    const prompt = `${notice}: ${JSON.stringify(worker)}, request ${second} (round 2 of 3, first request ${first}).`;
    const handoff = { sender: 'Lucidity', message: prompt, continuationOf: second };
    const continuation = { ...run([{ type: 'done', text: 'Coordinator follow-up.' }], true), prompt, agentHandoff: handoff };
    const report = { ...run([{ type: 'done', text: `${worker} · ${outcome}\n\nWorker details.` }], true), prompt: '',
      requestId: reportId, linkedCompletion: { handoffId: second } };
    const view = conversationView('workspace', [continuation, report, { ...report, requestId: replayId }]);
    assert.deepEqual([...view.hiddenMessageIds].sort(), [`${first}:user`, `${replayId}:handoff-completion`].sort());
    assert.ok(view.messages.some(message => message.text === prompt), 'the original transcript is still available');
    assert.deepEqual(view.messages.filter(message => !view.hiddenMessageIds.has(message.id)).map(message => message.text),
      ['Coordinator follow-up.', `${worker} · ${outcome}\n\nWorker details.`]);

    assert.ok(conversationView('workspace', [continuation]).hiddenMessageIds.has(`${first}:user`), 'hidden before its report loads');
    const conflicting = conversationView('workspace', [continuation, report,
      { ...report, requestId: replayId, frames: [{ type: 'done', text: 'Conflicting report.' }] }]);
    assert.ok(!conflicting.hiddenMessageIds.has(`${replayId}:handoff-completion`), 'a different report stays visible');

    const visible: ConversationRun[] = [
      { ...continuation, agentHandoff: undefined },
      { ...continuation, agentHandoff: { ...handoff, sender: 'Worker' } },
      { ...continuation, agentHandoff: { ...handoff, continuationOf: first } },
      { ...continuation, prompt: 'Meaningful next action' },
      { ...continuation, prompt: 'Inspect the result', agentHandoff: { ...handoff, message: 'Inspect the result' } },
      { ...continuation, fileNames: ['notes.md'] },
    ];
    for (const candidate of visible) {
      assert.equal(conversationView('workspace', [candidate, report]).hiddenMessageIds.has(`${first}:user`), false);
    }
    const queued = conversationView('workspace', [{ ...continuation, terminated: false, frames: [{ type: 'queue_state', state: 'queued' }] }, report]);
    assert.equal(queued.queue[0]?.text, prompt);
    assert.deepEqual(visibleQueue(queued), []);
    assert.equal(visibleQueue({ ...queued, queuePaused: true }).length, 1, 'a held queue shows what is waiting');
    const nextAction = { ...queued.queue[0]!, agentHandoff: { ...handoff, message: 'Inspect the result' } };
    assert.deepEqual(visibleQueue({ ...queued, queue: [...queued.queue, nextAction] }), [nextAction]);
    assert.ok(!queued.hiddenMessageIds.has(`${first}:user`));
  }
});

test('only a successful settled turn is ready to review', () => {
  const done = run([{ seq: 1, type: 'done', text: 'Done' }], true);
  assert.equal(conversationView('workspace', [done]).completedTurnId, first);
  for (const type of ['error', 'cancelled', 'queue_state']) {
    const next = { ...run([{ seq: 1, type, state: 'queued' }], type !== 'queue_state'), requestId: second };
    assert.equal(conversationView('workspace', [done, next]).completedTurnId, undefined, type);
  }
  const blocked = { ...run([{ seq: 1, type: 'queue_state', state: 'queued', paused: true }]), requestId: second };
  assert.equal(conversationView('workspace', [done, blocked]).completedTurnId, undefined, 'paused follow-up');
  const replay = createConversationProjector('workspace');
  assert.equal(replay([done], [], 'claude').completedTurnId, replay([mergeRun(done, done)], [], 'claude').completedTurnId);
});

test('a reserved agent ID cannot move a later handoff above the human turn', () => {
  const human = { ...run([{ seq: 1, type: 'accepted', at: 1_000 }, { seq: 2, type: 'done', text: 'Fixed' }], true),
    requestId: '01900000-0020-7000-8000-000000000001', prompt: 'Check the panel' };
  const agent = { ...run([{ seq: 1, type: 'accepted', at: 1_587 }, { seq: 2, type: 'queue_state', state: 'queued' }]),
    agentHandoff: { sender: 'Orchestrator', message: 'Handle the upgrade' } };
  const queued = conversationView('worker', [human, agent]);
  assert.deepEqual(queued.queue.map(item => item.at), [1_587]);
  const live = mergeRun(agent, run([{ seq: 3, type: 'delta', text: 'Checking' }]));
  const finished = mergeRun(live, run([{ seq: 4, type: 'done', text: 'Verified' }], true));
  for (const followUp of [live, finished]) {
    const view = conversationView('worker', [followUp, human]);
    assert.deepEqual(view.messages.map(message => message.text),
      ['Check the panel', 'Fixed', 'Handle the upgrade', followUp.terminated ? 'Verified' : 'Checking']);
    assert.deepEqual(view.messages.map(message => message.at), [1_000, 1_000, 1_587, 1_587]);
  }
});

test('a promoted human turn appears after older linked reports and keeps its IDs through stream and history', () => {
  const clock = Number.parseInt('019000000000', 16);
  const reportId = '01900000-0010-7000-8000-000000000001';
  const upload = { id: '01900000-0000-7000-8000-000000000068', name: 'Screenshot.png', mediaType: 'image/png',
    size: 4, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const report: WorkspaceRun = { requestId: reportId, prompt: '', terminated: true,
    linkedCompletion: { handoffId: second }, frames: [{ seq: 1, type: 'done', text: 'Worker · Reply received\n\nVerified.' }] };
  const pending = { ...run([]), localDraft: true, submittedWhileIdle: true, prompt: 'Check the screenshot' };
  const accepted = mergeRun(pending, { ...run([
    { seq: 1, type: 'accepted', at: clock + 2, attachments: [upload] },
    { seq: 2, type: 'queue_state', state: 'queued', at: clock + 3 },
  ]), submittedWhileIdle: false });
  assert.deepEqual(conversationView('workspace', [pending, report]).messages.map(m => m.id),
    [`${reportId}:handoff-completion`, `${first}:user`], 'an unaccepted device ID does not backdate the prompt');
  assert.equal(conversationView('workspace', [accepted, report]).queue[0]?.id, first);

  const running = mergeRun(accepted, run([{ seq: 3, type: 'queue_state', state: 'running', at: clock + 32 }]));
  const streamed = mergeRun(running, run([{ seq: 4, type: 'delta', text: 'Checking…', at: clock + 8 }]));
  const done = mergeRun(streamed, run([{ seq: 5, type: 'done', text: 'Checked.', at: clock + 50 }], true));
  const delayedHistory = mergeRun(done, { ...accepted, frames: [
    { seq: 1, type: 'accepted', attachments: [upload] },
    { seq: 2, type: 'queue_state', state: 'queued' },
  ] });
  const { localDraft, submittedWhileIdle, ...reopened } = delayedHistory;
  for (const current of [running, streamed, done, delayedHistory, reopened]) {
    const view = conversationView('workspace', [current, report]);
    assert.deepEqual(view.messages.map(m => m.id), [`${reportId}:handoff-completion`, `${first}:user`, `${first}:reply`]);
    assert.equal(view.messages[1].at, clock + 32);
    assert.equal(view.messages[1].attachmentRequestId, first);
    assert.deepEqual(view.messages[1].attachments, [upload]);
    assert.deepEqual(view.queue, []);
  }
  assert.equal(delayedHistory.frames[0].at, clock + 2, 'late metadata without a timestamp cannot erase the receipt time');
  assert.equal(conversationView('workspace', [reopened, report]).messages.at(-1)?.text, 'Checked.');
});

test('overlapping older pages and fresh heads keep daemon order for simultaneous turns', () => {
  const third = '01900000-0010-7000-8000-000000000003';
  const fourth = '01900000-0000-7000-8000-000000000004';
  const head = mergeHistoryOrder([], [second, first]);
  const older = mergeHistoryOrder(head, [third], second);
  const order = mergeHistoryOrder(older, [second, first, fourth]);
  assert.deepEqual(order, [third, second, first, fourth]);
  assert.equal(mergeHistoryOrder(order, [second, first, fourth]), order);
  const replay = createConversationProjector('workspace');
  const runs = [first, second, third, fourth].map(requestId => ({ ...run([
    { seq: 1, type: 'accepted', at: 1_000 }, { seq: 2, type: 'done', text: 'Done' },
  ], true), requestId }));
  assert.deepEqual(replay(runs, [], 'claude', order).messages.filter(m => m.role === 'user').map(m => m.id),
    order.map(id => `${id}:user`));
});

test('a steered prompt and its continuing reply follow reports delivered before steering', () => {
  const clock = Number.parseInt('019000000000', 16);
  const reportId = '01900000-0010-7000-8000-000000000001';
  const agentHandoff = { sender: 'Fixture worker', message: 'Use the new evidence.' };
  const target = { ...run([
    { seq: 1, type: 'queue_state', state: 'running', at: clock + 2 },
    { seq: 2, type: 'delta', text: 'Before correction' },
    { seq: 3, type: 'delta', text: 'Checking the evidence' },
  ]), steering: [{ id: second, prompt: 'Canonical handoff text', agentHandoff, afterSeq: 2 }] };
  const queued = { ...run([{ seq: 1, type: 'queue_state', state: 'queued', at: clock + 4 }]), requestId: second, agentHandoff };
  const report = { requestId: reportId, prompt: '', terminated: true, linkedCompletion: { handoffId: second },
    frames: [{ seq: 1, type: 'done', text: 'Linked worker report' }] };
  const stale = conversationView('workspace', [target, queued, report]);
  assert.equal(stale.messages.filter(m => m.id === `${second}:user`).length, 1);
  assert.deepEqual(stale.queue, [], 'a stale queue copy cannot reappear beside the anchored instruction');
  const accepted = mergeRun(queued, { ...queued, frames: [{ seq: 2, type: 'cancelled', queueAction: 'steer', at: clock + 32 }], terminated: true });
  const finished = mergeRun(target, run([{ seq: 4, type: 'done', text: 'Evidence verified' }], true));
  for (const active of [target, finished]) {
    const view = conversationView('workspace', [mergeRun(accepted, queued), report, active]);
    assert.deepEqual(view.messages.map(m => m.id), [`${first}:user`, `${first}:before:${second}`,
      `${reportId}:handoff-completion`, `${second}:user`, `${first}:reply`]);
    assert.deepEqual(view.messages.find(m => m.id === `${second}:user`)?.agentHandoff, agentHandoff);
    assert.deepEqual(view.queue, []);
  }
});

test('a handoff completion during a live turn stays above newer incoming instructions', () => {
  const reportId = '01900000-0010-7000-8000-000000000001';
  const instructionId = '01900000-0020-7000-8000-000000000001';
  const report: WorkspaceRun = {
    requestId: reportId, prompt: '', terminated: true,
    frames: [{ seq: 1, type: 'done', text: 'Worker finished' }],
    linkedCompletion: { handoffId: second },
  };
  const active = run([{ seq: 1, type: 'delta', text: 'Still working' }]);
  const steered = { ...active, steering: [{ id: instructionId, prompt: 'Use the report', afterSeq: 1 }] };
  assert.deepEqual(conversationView('workspace', [report, steered]).messages.map(message => message.text),
    ['Started on mobile', 'Still working', 'Worker finished', 'Use the report', '']);
});

test('activity follows newer entries without moving live text or duplicating queued follow-ups', () => {
  const reportId = '01900000-0010-7000-8000-000000000001';
  const firstFollowUp = '01900000-0020-7000-8000-000000000001';
  const secondFollowUp = '01900000-0030-7000-8000-000000000001';
  const active = run([{ seq: 1, type: 'delta', text: 'Still working' }]);
  const report: WorkspaceRun = {
    requestId: reportId, prompt: '', terminated: true,
    frames: [{ seq: 1, type: 'done', text: 'Worker finished' }],
    linkedCompletion: { handoffId: second },
  };
  const followUp = (requestId: string) => ({
    ...run([{ seq: 1, type: 'queue_state', state: 'queued' }]), requestId, prompt: 'Next message',
  });
  const view = conversationView('workspace', [followUp(secondFollowUp), report, active, followUp(firstFollowUp)]);
  assert.deepEqual(view.queue.map(item => item.id), [firstFollowUp, secondFollowUp]);
  assert.deepEqual(view.messages.map(message => message.text), ['Started on mobile', 'Still working', 'Worker finished']);
  assert.deepEqual(liveTranscriptActivity(view.messages), { message: view.messages[1], inline: false });
  assert.equal(liveTranscriptActivity(conversationView('workspace', [active]).messages)?.inline, true);

  const completed = mergeRun(active, run([{ seq: 2, type: 'done', text: 'Finished' }], true));
  const settled = conversationView('workspace', [report, completed, followUp(firstFollowUp)]);
  assert.deepEqual(settled.messages.map(message => message.text), ['Started on mobile', 'Finished', 'Worker finished']);
  assert.equal(liveTranscriptActivity(settled.messages), undefined);
});

test('code-result counts arrive after done and survive history replay without keeping the diff', () => {
  const completed = run([{ seq: 1, type: 'done', text: 'Updated the layout.' }], true);
  assert.equal(conversationView('workspace', [completed]).messages.at(-1)?.changes, undefined);
  const result = { seq: 2, type: 'code_result', changes: { added: 133, removed: 12, files: ['app.tsx'] }, diff: 'raw diff stays out of the renderer' };
  const live = mergeRun(completed, run([result], true));
  const replay = run([...completed.frames, result], true);
  const liveView = conversationView('workspace', [live]);
  assert.deepEqual(liveView, conversationView('workspace', [replay]));
  assert.deepEqual(liveView.messages.at(-1)?.changes, { added: 133, removed: 12 });
  assert.equal(JSON.stringify(liveView).includes('raw diff'), false);
  assert.equal(liveView.messages[0].changes, undefined, 'counts belong to the reply, not the prompt');
});

test('saved mobile changes include zero counts, while absent or invalid counts stay hidden', () => {
  const legacy = [{ id: 'legacy', role: 'lucid' as const, text: 'Saved reply', changes: { added: 0, removed: 9, files: [] } }];
  assert.deepEqual(conversationView('workspace', [], legacy).messages[0].changes, { added: 0, removed: 9 });
  for (const changes of [undefined, null, {}, { added: -1, removed: 2 }, { added: '1', removed: 2 }, { added: 1, removed: NaN }]) {
    const saved = run([{ seq: 1, type: 'done', text: 'No count available' }, { seq: 2, type: 'code_result', changes }], true);
    assert.equal(conversationView('workspace', [saved]).messages.at(-1)?.changes, undefined);
  }
});

test('delivery and shell overlays preserve accepted instructions between streamed segments', () => {
  const instructionId = '01900000-0010-7000-8000-000000000001';
  const current: ConversationRun = { ...run([{ seq: 1, type: 'delta', text: 'Before instruction' },
    { seq: 2, type: 'delta', text: 'After instruction' }]),
    steering: [{ id: instructionId, prompt: 'Correction', afterSeq: 1 }] };
  const messages = conversationView('workspace', [current]).messages;
  const at = messages[0].at!;
  const merged = insertConversationOverlays(messages, [
    { id: 'pending', role: 'user', text: 'Sending next message', at: at + 32 },
    { id: 'shell', role: 'notice', text: 'Shell output', at: at + 8 },
  ]);
  assert.deepEqual(merged.map(message => message.text), ['Started on mobile', 'Before instruction', 'Shell output',
    'Correction', 'After instruction', 'Sending next message']);
  assert.deepEqual(merged.filter(message => messages.includes(message)), messages);
  assert.equal(messages.length, 4, 'overlays do not mutate cached history');
});

test('cached histories avoid frame replay and still reflect live updates, removal and provider changes', () => {
  const project = createConversationProjector('workspace');
  let reads = 0;
  const frames = [{ seq: 1, type: 'done', text: 'Saved response' }];
  const saved = { ...run([], true), get frames() { reads++; return frames; } };
  const initial = project([saved], undefined, 'codex');
  const initialReads = reads;
  // Local delivery and shell overlays must not contaminate the cached history.
  initial.messages.push({ id: 'local', role: 'notice', text: 'Sending…' });
  const repeat = project([saved], undefined, 'codex');
  assert.equal(reads, initialReads, 'unchanged background histories must not replay raw frames');
  assert.equal(repeat.messages.length, initial.messages.length - 1);
  assert.equal(repeat.messages[0], initial.messages[0]);
  const changedProvider = project([saved], undefined, 'claude');
  assert.equal(changedProvider.messages.at(-1)?.provider, 'claude');
  const updated = mergeRun(saved, run([{ seq: 2, type: 'done', text: 'New response' }], true));
  assert.equal(project([updated], undefined, 'claude').messages.at(-1)?.text, 'New response');
  assert.deepEqual(project([], undefined, 'claude').messages, []);
  const legacy = [{ id: 'legacy', role: 'user' as const, text: 'Imported prompt' }];
  assert.equal(project([], legacy, 'claude').messages[0]?.text, 'Imported prompt');
  assert.deepEqual(project([], [], 'claude').messages, []);
});

test('idle sends stay in chat through acceptance and startup without claiming to be running', () => {
  let current: ConversationRun = { ...run([]), submittedWhileIdle: true };
  for (const frames of [[], [{ seq: 1, type: 'accepted' }], [{ seq: 2, type: 'queue_state', state: 'queued' }]]) {
    current = mergeRun(current, run(frames));
    const view = conversationView('workspace', [current]);
    assert.deepEqual(view.queue, []);
    assert.equal(view.messages.length, 1);
    assert.equal(view.messages[0].id, `${first}:user`);
    assert.equal(view.activeId, undefined);
    assert.equal(view.status, 'idle');
    assert.equal(view.activity, 'Waiting for computer…');
  }
  current = mergeRun(current, run([{ seq: 3, type: 'queue_state', state: 'running' }]));
  const view = conversationView('workspace', [current]);
  assert.equal(view.activeId, first);
  assert.equal(view.messages.filter(message => message.role === 'user').length, 1);
  assert.equal(view.messages.at(-1)?.live, true);
});

test('explicit holds override idle placement while follow-ups and remote waiting turns stay queued', () => {
  const waiting = run([{ seq: 1, type: 'queue_state', state: 'queued' }]);
  for (const submittedWhileIdle of [false, undefined])
    assert.equal(conversationView('workspace', [{ ...waiting, submittedWhileIdle }]).queue[0]?.id, first);
  const idle = { ...waiting, submittedWhileIdle: true };
  const held = mergeRun(idle, run([{ seq: 2, type: 'queue_state', state: 'queued', blockedBy: second }]));
  const view = conversationView('workspace', [held]);
  assert.equal(view.queuePaused, true);
  assert.equal(view.queue[0]?.id, first);
  assert.deepEqual(view.messages, []);
  const released = mergeRun(held, run([{ seq: 3, type: 'queue_state', state: 'queued' }]));
  assert.equal(conversationView('workspace', [released]).messages[0]?.id, `${first}:user`);
});

test('only the live reply animates, and tool labels share the mobile state mapping', () => {
  const old = run([{ seq: 1, type: 'cancelled' }], true);
  const current = { ...run([{ seq: 1, type: 'queue_state', state: 'running' }]), requestId: second };
  let replies = conversationView('workspace', [old, current]).messages.filter(message => message.role === 'assistant');
  assert.equal(replies[0]?.live, false); assert.equal(replies[0]?.stopped, true);
  assert.equal(replies[1]?.live, true);
  current.frames.push({ seq: 2, type: 'tool_call', phase: 'start', name: 'Read' },
    { seq: 3, type: 'tool_call', phase: 'end', name: 'Read' }, { seq: 4, type: 'delta', text: 'Reviewing the file.' });
  let reply = conversationView('workspace', [old, current]).messages.at(-1)!;
  assert.equal(reply.tools?.length, 1, 'tool endings do not count twice');
  assert.equal(orbStateForTurn(reply.tools, true), 'searching');
  assert.equal(toolLineLabel(reply.tools!, true), 'Read…');
  current.frames.push({ seq: 5, type: 'tool_call', phase: 'start', name: 'Edit' });
  reply = conversationView('workspace', [current]).messages.at(-1)!;
  assert.equal(orbStateForTurn(reply.tools, true), 'solving');
  current.frames.push({ seq: 6, type: 'done', text: 'Finished.' }); current.terminated = true;
  reply = conversationView('workspace', [current]).messages.at(-1)!;
  assert.equal(reply.live, false); assert.equal(toolLineLabel(reply.tools!, false), 'Read and 1 more tool used');
  assert.equal(orbStateForTurn([], true), 'shaping');
  assert.equal(orbStateForTurn([], false), 'working');
});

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
  assert.equal(view.error, undefined);
  assert.ok(view.messages.some((message) => message.text.includes('Some changes may already be complete')));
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

test('accepted steering survives stale history without duplicate user messages', () => {
  const active = run([{ seq: 1, type: 'queue_state', state: 'running' }]);
  const steered = { ...active, steering: [{ id: second, prompt: 'Keep the existing component' }] };
  const merged = mergeRun(mergeRun(steered, active), steered);
  assert.equal(conversationView('workspace', [merged]).messages.filter(m => m.text === 'Keep the existing component').length, 1);
});

test('accepted steering freezes prior output and streams below the instruction through refresh and completion', () => {
  let current = mergeRun(undefined, run([
    { seq: 1, type: 'delta', text: 'Before correction.' },
    { seq: 2, type: 'tool_call', phase: 'start', name: 'Read' },
  ]));
  current = mergeRun(current, { ...current, steering: [{ id: second, prompt: 'Use blue' }] });
  const before = conversationView('workspace', [current]).messages;
  assert.deepEqual(before.map(m => m.text), ['Started on mobile', 'Before correction.', 'Use blue', '']);
  assert.equal(before[1].live, false);
  assert.equal(before.at(-1)?.live, true);
  current = mergeRun(current, run([
    { seq: 3, type: 'delta', text: 'Applying blue.' },
    { seq: 4, type: 'tool_call', phase: 'start', name: 'Edit' },
  ]));
  const view = conversationView('workspace', [current]);
  assert.deepEqual(view.messages.map(m => m.text), ['Started on mobile', 'Before correction.', 'Use blue', 'Applying blue.']);
  assert.deepEqual(view.messages.at(-1)?.tools, [{ name: 'Edit', afterChars: 'Applying blue.'.length }]);
  const stale = { ...run([{ seq: 1, type: 'delta', text: 'Before correction.' }]), steering: [{ id: second, prompt: 'Use blue' }] };
  assert.deepEqual(conversationView('workspace', [mergeRun(current, stale)]).messages, view.messages);
  current = mergeRun(current, run([{ seq: 5, type: 'done', text: 'Blue is ready.' }], true));
  assert.deepEqual(conversationView('workspace', [current]).messages.map(m => m.text),
    ['Started on mobile', 'Before correction.', 'Use blue', 'Blue is ready.']);
  assert.equal(conversationView('workspace', [current]).messages.some(m => m.live), false);
});

test('durable boundaries restore multiple instructions and remove the steered queue copy', () => {
  const third = '01900000-0000-7000-8000-000000000003';
  const current = { ...run([
    { seq: 1, type: 'delta', text: 'One' }, { seq: 2, type: 'delta', text: 'Two' },
    { seq: 3, type: 'delta', text: 'Three' },
  ]), steering: [{ id: second, prompt: 'First correction', afterSeq: 1 }, { id: third, prompt: 'Second correction', afterSeq: 2 }] };
  const queued = { ...run([{ seq: 1, type: 'cancelled', queueAction: 'steer' }], true), requestId: second, prompt: 'First correction' };
  const view = conversationView('workspace', [queued, current]);
  assert.deepEqual(view.messages.map(m => m.text), ['Started on mobile', 'One', 'First correction', 'Two', 'Second correction', 'Three']);
  assert.equal(view.messages.filter(m => m.live).length, 1);
  assert.equal(new Set(view.messages.map(m => m.id)).size, view.messages.length);
});

test('steering before output and multiple instructions at one boundary produce no empty old replies', () => {
  const current = { ...run([{ seq: 1, type: 'delta', text: 'Response' }]), steering: [
    { id: 'a', prompt: 'First', afterSeq: 0 }, { id: 'b', prompt: 'Second', afterSeq: 0 },
  ] };
  assert.deepEqual(conversationView('workspace', [current]).messages.map(m => m.text), ['Started on mobile', 'First', 'Second', 'Response']);
  const failed = mergeRun(current, run([{ seq: 2, type: 'error', message: 'Failed' }], true));
  assert.equal(conversationView('workspace', [failed]).messages.some(m => m.live), false);
});

test('image-only messages show attachments without generated text before and after history reload', () => {
  const image = { mediaType: 'image/png' as const, dataBase64: 'cGljdHVyZQ==' };
  const current: ConversationRun = { ...run([{ seq: 1, type: 'done', text: 'Seen.' }], true),
    prompt: 'Please look at the attached images.', imageOnly: true, imageCount: 1, images: [image] };
  const live = conversationView('workspace', [current]).messages[0];
  assert.equal(live.text, '');
  assert.equal(live.images?.[0].dataUrl, 'data:image/png;base64,cGljdHVyZQ==');
  const { images, ...saved } = current;
  const restored = conversationView('workspace', [saved]).messages[0];
  assert.equal(restored.text, '');
  assert.deepEqual(restored.images, [{ requestId: first, steeringId: undefined, index: 0 }]);
  assert.equal(conversationView('workspace', [{ ...saved, imageOnly: false }]).messages[0].text, current.prompt,
    'Explicitly typed text must not be hidden');
  assert.equal(conversationView('workspace', [{ ...saved, imageOnly: undefined }]).messages[0].text, '',
    'Older image-only requests also hide their generated prompt');
  const steering = conversationView('workspace', [{ ...run([{ seq: 1, type: 'delta', text: 'Before' }]),
    steering: [{ id: second, prompt: current.prompt, imageOnly: true, imageCount: 1, afterSeq: 1 }] }]);
  const correction = steering.messages.find(message => message.id === `${second}:user`)!;
  assert.equal(correction.text, '');
  assert.deepEqual(correction.images, [{ requestId: first, steeringId: second, index: 0 }]);
});

test('a provider retry shows while it is the latest thing to happen and not after', () => {
  const running = [{ seq: 1, type: 'queue_state', state: 'running' }];
  const retry = (seq: number, attempt: number) => ({ seq, type: 'retry', attempt, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' });
  const latest = (frames: Record<string, unknown>[], terminated = false) => conversationView('workspace', [run(frames, terminated)]).messages.at(-1);
  assert.deepEqual(latest([...running, retry(2, 7), retry(3, 8)])?.retrying,
    { attempt: 8, maxRetries: 10, retryInMs: 39_000, kind: 'connection', provider: 'claude' });
  // A progress check or queue update in the middle does not mean the retry ended.
  assert.equal(latest([...running, retry(2, 8), { seq: 3, type: 'queue_state', state: 'running' }])?.retrying?.attempt, 8);
  // Output, a result or the turn ending does.
  assert.equal(latest([...running, retry(2, 8), { seq: 3, type: 'delta', text: 'Back.' }])?.retrying, undefined);
  assert.equal(latest([...running, retry(2, 8), { seq: 3, type: 'tool_call', name: 'Read', phase: 'start' }])?.retrying, undefined);
  assert.equal(latest([...running, retry(2, 8), { seq: 3, type: 'error', message: 'Gave up.' }], true)?.retrying, undefined);
  // A frame this build cannot read is ignored.
  assert.equal(latest([...running, { seq: 2, type: 'retry', attempt: 'eight' }])?.retrying, undefined);
});

test('compaction is projected for a running turn and never left on a finished reply', () => {
  const frames = [{ seq: 1, type: 'queue_state', state: 'running' }, { seq: 2, type: 'compaction', phase: 'start' }];
  assert.equal(conversationView('workspace', [run(frames)]).messages.at(-1)?.compacting, true);
  assert.equal(conversationView('workspace', [run([...frames, { seq: 3, type: 'compaction', phase: 'end' }])]).messages.at(-1)?.compacting, false);
  assert.equal(conversationView('workspace', [run([...frames, { seq: 3, type: 'done', text: 'Done' }], true)]).messages.at(-1)?.compacting, false);
});

test('switching conversations rebuilds the original start and final duration from saved frames', () => {
  const frames = [
    { seq: 1, type: 'queue_state', state: 'queued', at: 1_000 },
    { seq: 2, type: 'queue_state', state: 'running', at: 10_000 },
    { seq: 3, type: 'compaction', phase: 'start', at: 20_000 },
  ];
  for (let visit = 0; visit < 2; visit++)
    assert.equal(conversationView('workspace', [run(frames)]).messages.at(-1)?.startedAt, 10_000);
  const reply = conversationView('workspace', [run([...frames, { seq: 4, type: 'done', text: 'Done', at: 70_000 }], true)]).messages.at(-1)!;
  assert.equal(reply.startedAt, 10_000);
  assert.equal(reply.finishedAt, 70_000);
});


test('attachment filenames survive live, reloaded and steering messages without image bytes', () => {
  const image = { name: 'Screenshot.png', mediaType: 'image/png' as const, dataBase64: 'cGljdHVyZQ==' };
  const live = { ...run([], false), submittedWhileIdle: true, images: [image] };
  assert.equal(conversationView('workspace', [live]).messages[0].images?.[0].name, image.name);
  const saved = { ...run([{ seq: 1, type: 'done', text: 'Seen' }], true), imageCount: 2, imageNames: [image.name, null] };
  const restored = conversationView('workspace', [saved]).messages[0].images!;
  assert.equal(restored[0].name, image.name);
  assert.equal(restored[0].dataUrl, undefined);
  assert.equal(restored[1].name, undefined, 'legacy unnamed attachments keep a neutral fallback');
  const steering = conversationView('workspace', [{ ...saved, steering: [{ id: second, prompt: 'Look', imageCount: 1, imageNames: ['Correction.png'] }] }]);
  assert.equal(steering.messages.find(message => message.id === `${second}:user`)?.images?.[0].name, 'Correction.png');
});


test('handoff attribution survives queue, execution and history reload without relabeling human text', () => {
  const agentHandoff = { sender: 'Main checkout', message: 'Review the change.' };
  const run = { requestId: 'handoff', prompt: 'Canonical execution instructions', agentHandoff, terminated: false, frames: [] as Record<string, unknown>[] };
  assert.deepEqual(conversationView('worker', [run]).queue[0]?.agentHandoff, agentHandoff);
  for (const type of ['delta', 'done', 'error', 'cancelled']) {
    const view = conversationView('worker', [{ ...run, terminated: type !== 'delta', frames: [{ seq: 1, type, text: 'Reply' }] }]);
    assert.deepEqual(view.messages[0]?.agentHandoff, agentHandoff);
    assert.equal(view.messages[0]?.text, agentHandoff.message);
  }
  const human = conversationView('worker', [{ ...run, agentHandoff: undefined, prompt: 'Agent message from Main', terminated: true }]);
  assert.equal(human.messages[0]?.agentHandoff, undefined);
});

test('manually steered agent messages retain their identity and display text across history versions', () => {
  const agentHandoff = { sender: 'Desktop Chat', message: 'Review the shared task sidebar.',
    sourceConversationId: '["code","repo","worker"]',
    owner: { id: '01900000-0000-7000-8000-000000000003', name: 'Fixture owner', handle: 'fixture', avatarUrl: 'https://example.com/avatar.png' } };
  const queued = { requestId: second, prompt: 'Canonical execution instructions', agentHandoff, terminated: true,
    frames: [{ seq: 1, type: 'cancelled', queueAction: 'steer' }] };
  const active = run([{ seq: 1, type: 'delta', text: 'Before' }, { seq: 2, type: 'done', text: 'After' }], true);
  for (const savedMetadata of [false, true]) {
    const current = { ...active, steering: [{ id: second, prompt: queued.prompt, afterSeq: 1,
      ...(savedMetadata ? { agentHandoff } : {}) }] };
    // New history is self-contained; older hosts still send the original queue record.
    const view = conversationView('workspace', savedMetadata ? [current] : [current, queued]);
    const message = view.messages.find(item => item.id === `${second}:user`)!;
    assert.deepEqual(message.agentHandoff, agentHandoff);
    assert.equal(message.text, agentHandoff.message);
    assert.equal(view.messages.filter(item => item.id === message.id).length, 1);
    assert.equal(view.messages.some(item => item.text === queued.prompt), false);
  }
  const human = conversationView('workspace', [{ ...active, steering: [{ id: second,
    prompt: 'Agent message from Desktop Chat', afterSeq: 1 }] }]);
  assert.equal(human.messages.find(item => item.id === `${second}:user`)?.agentHandoff, undefined);
});


test('saved message reply actions and references survive projection without treating notices or live text as replyable', () => {
  const replyTo = { version: 1 as const, conversationId: 'saved', messageId: 'old', kind: 'legacy' as const, revision: 'a'.repeat(64) };
  const saved = { ...run([{ seq: 1, type: 'done', text: 'Saved reply' }], true), replyTo };
  const view = conversationView('workspace', [saved], [{ id: 'old', role: 'user', text: 'Old prompt' }, { id: 'notice', role: 'notice', text: 'System notice' }]);
  assert.equal(view.messages.find(m => m.id === 'old')?.canReply, true);
  assert.equal(view.messages.find(m => m.id === 'notice')?.canReply, false);
  assert.equal(view.messages.find(m => m.id === `${first}:reply`)?.canReply, true);
  assert.deepEqual(view.messages.find(m => m.id === `${first}:user`)?.replyTo, replyTo);
  const live = conversationView('workspace', [run([{ seq: 1, type: 'delta', text: 'In progress' }])]);
  assert.ok(live.messages.every(message => !message.canReply));
  assert.deepEqual(conversationView('workspace', [{ ...run([]), replyTo }]).queue[0]?.replyTo, replyTo);
});

test('manual queue pause projects from history and stays separate from interruption holds', () => {
  const paused = { ...run([{ seq: 1, type: 'queue_state', state: 'queued', paused: true }]), submittedWhileIdle: true };
  const view = conversationView('workspace', [paused]);
  assert.equal(view.queueManuallyPaused, true);
  assert.equal(view.queuePaused, true);
  assert.equal(view.status, 'idle');
  assert.equal(view.queue[0]?.id, first);
  assert.equal(view.messages.length, 0);
  const resumed = mergeRun(paused, run([{ seq: 2, type: 'queue_state', state: 'queued', paused: false, blockedBy: second }]));
  const held = conversationView('workspace', [resumed]);
  assert.equal(held.queueManuallyPaused, false);
  assert.equal(held.queuePaused, true);
  const released = mergeRun(resumed, run([{ seq: 3, type: 'queue_state', state: 'running' }]));
  assert.equal(conversationView('workspace', [released]).queuePaused, false);
});


test('queued handoffs keep their original creation time when moving into history', () => {
  const handoff = { ...run([{ seq: 1, type: 'queue_state', state: 'queued' }]), agentHandoff: { sender: 'Main', message: 'Please review.' } };
  const at = Number.parseInt(first.replaceAll('-', '').slice(0, 12), 16);
  assert.equal(conversationView('workspace', [handoff]).queue[0]?.at, at);
  assert.equal(conversationView('workspace', [{ ...handoff, terminated: true }]).messages[0]?.at, at);
  assert.equal(conversationView('workspace', [{ ...handoff, requestId: 'legacy-id' }]).queue[0]?.at, undefined);
});

test('daemon attachment references restore both sides of a turn and retain tombstones over accepted replay', () => {
  const requestId = '0192f3a0-0000-7000-8000-00000000abcd';
  const upload = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'photo.jpg', mediaType: 'image/jpeg', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const generated = { ...upload, id: '0192f3a0-0000-7000-8000-000000000002', name: 'result.jpg', origin: 'generated' as const };
  const result = conversationView('work', [{ requestId, prompt: 'Look', terminated: true, attachments: [{ ...upload, deleted: true }], frames: [
    { type: 'accepted', requestId, seq: 1, attachments: [upload] },
    { type: 'attachment', requestId, seq: 2, attachment: generated },
    { type: 'attachment', requestId, seq: 3, attachment: generated },
    { type: 'done', requestId, seq: 4, text: '' },
  ] }]);
  assert.equal(result.messages[0]?.attachments?.[0]?.deleted, true);
  assert.deepEqual(result.messages[1]?.attachments, [generated]);
  assert.equal(result.messages[1]?.attachmentRequestId, requestId);
});

test('steering attachments read with the owning parent turn', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'screen.jpg', mediaType: 'image/jpeg', size: 5, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const view = conversationView('work', [{ requestId: first, prompt: 'Start', terminated: true,
    steering: [{ id: second, prompt: 'Use this', attachments: [attachment], afterSeq: 1 }],
    frames: [{ type: 'delta', seq: 1, text: 'Before' }, { type: 'done', seq: 2, text: 'After' }] }]);
  const correction = view.messages.find(message => message.text === 'Use this');
  assert.deepEqual(correction?.attachments, [attachment]);
  assert.equal(correction?.attachmentRequestId, first);
});

test('queued steering keeps its file bound to the original queued request', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'screen.jpg', mediaType: 'image/jpeg', size: 5, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const target = run([{ seq: 1, type: 'delta', text: 'Reviewing' }]);
  const queued = { ...run([
    { seq: 1, type: 'accepted', attachments: [attachment] },
    { seq: 2, type: 'queue_state', state: 'queued' },
  ]), requestId: second };
  const correction = { id: second, prompt: 'Use this screenshot', afterSeq: 1 };
  const promoted = mergeRun(queued, { ...queued, frames: [{ seq: 3, type: 'cancelled', queueAction: 'steer' }], terminated: true });
  const versions: [ConversationRun, NonNullable<ConversationRun['steering']>[number]][] = [
    [queued, { ...correction, fromQueue: true as const }],
    [promoted, { ...correction, attachments: [attachment] }],
    [mergeRun(promoted, queued), { ...correction, attachments: [{ ...attachment, deleted: true as const }] }],
  ];
  for (const [source, instruction] of versions) {
    const view = conversationView('work', [{ ...target, steering: [instruction] }, source]);
    const message = view.messages.find(item => item.id === `${second}:user`)!;
    assert.equal(message.attachmentRequestId, second);
    assert.deepEqual(message.attachments?.[0], instruction.attachments?.[0] ?? attachment);
    assert.equal(view.messages.filter(item => item.id === message.id).length, 1);
  }
  const partial = conversationView('work', [{ ...target, steering: [{ ...correction, attachments: [attachment] }] }]);
  assert.equal(partial.messages.find(item => item.id === `${second}:user`)?.attachmentRequestId, first,
    'without queue evidence the client does not guess a different owner');
});

test('stale snapshots cannot resurrect incoming, generated or steering attachment tombstones', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'file.txt', mediaType: 'text/plain', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const old = { requestId: first, prompt: 'Look', attachments: [attachment], terminated: true,
    steering: [{ id: second, prompt: 'Use', attachments: [attachment], afterSeq: 0 }],
    frames: [{ type: 'attachment', seq: 1, attachment }, { type: 'done', seq: 2, text: '' }] };
  const deleted = { ...old, attachments: [{ ...attachment, deleted: true as const }],
    steering: [{ ...old.steering[0], attachments: [{ ...attachment, deleted: true as const }] }],
    frames: [{ ...old.frames[0], attachment: { ...attachment, deleted: true } }, old.frames[1]] };
  const view = conversationView('work', [mergeRun(deleted, old)]);
  const refs = view.messages.flatMap(message => message.attachments ?? []);
  assert.equal(refs.length, 3);
  assert.ok(refs.every(item => item.deleted));
});

test('a turn that failed before producing anything shows the reason without an empty reply bubble', () => {
  const reason = 'The previous message failed: Claude is rate limited. This message was not sent. Send it again to retry.';
  const failed = run([{ seq: 1, type: 'error', code: 'previous_failed', message: reason }], true);
  const messages = conversationView('workspace', [failed]).messages;
  assert.equal(messages.some(m => m.role === 'assistant'), false);
  assert.equal(messages.find(m => m.id.endsWith(':error'))?.text, reason);
  const partial = run([{ seq: 1, type: 'delta', text: 'Half an answer' }, { seq: 2, type: 'error', message: 'Dropped' }], true);
  assert.equal(conversationView('workspace', [partial]).messages.find(m => m.role === 'assistant')?.text, 'Half an answer');
});

test('a classified provider failure keeps its kind and original text for the notice', () => {
  const detail = '{"error":{"message":"Model unavailable.","code":"model_not_found"}}';
  const failed = run([{ seq: 1, type: 'error', message: 'Model unavailable.', kind: 'model_unavailable', detail }], true);
  const notice = conversationView('workspace', [failed]).messages.find(m => m.id.endsWith(':error'));
  assert.deepEqual(notice?.failure, { kind: 'model_unavailable', detail });
  const unknown = run([{ seq: 1, type: 'error', message: 'Failed', kind: 'invented' }], true);
  assert.equal(conversationView('workspace', [unknown]).messages.find(m => m.id.endsWith(':error'))?.failure, undefined);
});

test('only the current terminal provider failure marks a conversation', () => {
  const message = 'API Error: Unable to connect to API (EPROTO)';
  const recover = (frames: WorkspaceRun['frames'], terminated = false) => ({ ...run(frames, terminated), requestId: second });
  for (const metadata of [{ kind: 'busy' }, { provider: 'claude' }]) {
    const failed = run([{ seq: 1, type: 'error', message, ...metadata }], true);
    assert.equal(conversationView('workspace', [failed]).providerTurnFailed, true);
    const retrying = recover([{ seq: 1, type: 'queue_state', state: 'running' }]);
    assert.equal(conversationView('workspace', [failed, retrying]).providerTurnFailed, false);
    const recovered = recover([{ seq: 1, type: 'done', text: `The original error was "${message}".` }], true);
    const view = conversationView('workspace', [failed, recovered]);
    assert.equal(view.providerTurnFailed, false);
    assert.equal(view.messages.some(item => item.role === 'notice' && item.text === message), true);
  }
  for (const runWithoutProviderFailure of [
    run([{ seq: 1, type: 'delta', text: message }]),
    run([{ seq: 1, type: 'error', message }], true),
    run([{ seq: 1, type: 'error', code: 'interrupted_unknown', provider: 'claude' }], true),
  ]) {
    assert.equal(conversationView('workspace', [runWithoutProviderFailure]).providerTurnFailed, false);
  }
});

test('a message waiting for a connection sits in the queue with the reason, then answers once', () => {
  const waiting = { type: 'queue_state', state: 'queued', queuePosition: 0, paused: false, waiting: 'connection',
    message: 'Waiting for internet. This will run when you’re back online.' };
  const run = (frames: Record<string, unknown>[], terminated = false) => ({ requestId: 'a', prompt: 'Change the header', submittedWhileIdle: true,
    frames: frames.map((frame, index) => ({ ...frame, requestId: 'a', seq: index + 1 })), terminated });
  const frames = [{ type: 'accepted' }, { type: 'queue_state', state: 'running' },
    { type: 'retry', attempt: 10, maxRetries: 10, retryInMs: 1, kind: 'connection', provider: 'claude' }, waiting];
  const behind = { requestId: 'b', prompt: 'Then the footer', frames: [{ type: 'queue_state', state: 'queued', queuePosition: 1,
    message: waiting.message, requestId: 'b', seq: 1 }], terminated: false };
  const held = conversationView('source', [run(frames), behind]);
  assert.deepEqual(held.queue.map(prompt => [prompt.text, !!prompt.waitingForInternet]), [['Change the header', true], ['Then the footer', false]]);
  assert.equal(held.activity, waiting.message);
  assert.equal(held.status, 'idle');
  assert.equal(held.queuePaused, false);
  assert.deepEqual(held.messages, []);

  const done = conversationView('source', [run([...frames, { type: 'queue_state', state: 'queued', queuePosition: 0 },
    { type: 'queue_state', state: 'running' }, { type: 'delta', text: 'Done' }, { type: 'done', text: 'Done' }], true)]);
  assert.deepEqual(done.messages.map(message => [message.role, message.text]), [['user', 'Change the header'], ['assistant', 'Done']]);
  assert.deepEqual(done.queue, []);
});

test('a turn waiting on a background job says so, and a message it keeps queued says why', () => {
  const waiting = 'Waiting for a background job. You can keep chatting.', why = 'Runs after the background job, because the model settings changed.';
  const held = run([{ seq: 1, type: 'delta', text: 'Started the upload.' }, { seq: 2, type: 'queue_state', state: 'running', backgroundWait: true, message: waiting }]);
  const kept = { ...run([{ seq: 1, type: 'queue_state', state: 'queued', backgroundWait: true, message: why }]), requestId: second, prompt: 'And then?' };
  const view = conversationView('workspace', [held, kept]);
  assert.equal(liveTranscriptActivity(view.messages)?.message.waitingOnJob, waiting);
  assert.equal(view.queue[0].note, why);

  const resumed = mergeRun(held, run([{ seq: 3, type: 'queue_state', state: 'running', message: 'Working…' }]));
  assert.equal(liveTranscriptActivity(conversationView('workspace', [resumed]).messages)?.message.waitingOnJob, undefined);
  const released = mergeRun(held, run([{ seq: 3, type: 'done', text: 'Started the upload.' }], true));
  const answered = { ...run([{ seq: 1, type: 'queue_state', state: 'running' }, { seq: 2, type: 'done', text: 'Four.' }], true), requestId: second, prompt: 'And then?' };
  const settled = conversationView('workspace', [released, answered]);
  assert.deepEqual(settled.messages.map(message => message.text), ['Started on mobile', 'Started the upload.', 'And then?', 'Four.']);
  assert.ok(settled.messages.every(message => !message.waitingOnJob));
});
