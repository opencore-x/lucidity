import test from 'node:test';
import assert from 'node:assert/strict';
import { workerHistory, workerRunMessages } from './workerHistory';
import type { AskMessage } from '@/hooks/useLucidAsk';
import { activityAfterLinkedReports, applyTranscriptTiming, canSteerQueued, createSendingTurn, interruptTurn, isQueuedTurn, queueSummary, settleQueuedMessage, transcriptMessages } from './chat-transcript';
import { HistoryPages } from '@lucidity/shared';
import { checkoutMessages } from './checkoutHistory';
import { settleReplyRecovery, restoreCachedTurn } from './turnRecovery';

const clock = 0x019000000000;
const request = (tick: number) => `01900000-${tick.toString(16).padStart(4, '0')}-7000-8000-000000000001`;
const linkedReport = (tick: number) => ({ requestId: request(tick), prompt: '', terminated: true,
  linkedCompletion: { handoffId: request(tick - 1) }, frames: [{ seq: 1, type: 'done', text: `Worker ${tick}` }] });

for (const kind of ['Main', 'worker']) {
  test(`${kind} keeps interrupted cached turns and linked replies until its delayed head arrives`, async () => {
    const runs = [5, 15, 25, 35].map(tick => ({ requestId: request(tick), prompt: `Prompt ${tick}`, terminated: false,
      frames: [{ seq: 1, type: 'delta', text: `Partial ${tick}`, at: clock + tick }] }));
    const newer = { ...runs[3]!, terminated: true, frames: [{ seq: 1, type: 'done', text: 'Newer answer', at: clock + 36 }] };
    const checkout = { repoId: 'repo', conversationId: 'main', revision: '0' };
    const context = { computerId: 'mac', revision: '0' };
    const cachedSnapshot = { workers: [], checkout, runs: [runs[0]!, linkedReport(10), runs[1]!, linkedReport(20), runs[2]!, newer] };
    const merge = (snapshot: typeof cachedSnapshot, cached: AskMessage[]) => kind === 'Main'
      ? checkoutMessages(snapshot, cached, context, 'mac') : workerHistory(snapshot, cached, 'mac');
    let cached = merge(cachedSnapshot, []).map(m => restoreCachedTurn(m, clock + 3 * 60 * 60_000)!);
    const ids = cached.map(m => m.id);
    assert.equal(cached.filter(m => m.state === 'interrupted').length, 3);
    let applyHead!: (snapshot: typeof cachedSnapshot) => void;
    const head = new Promise<typeof cachedSnapshot>(resolve => { applyHead = resolve; });
    const applying = head.then(snapshot => { cached = merge(snapshot, cached); });
    cached = cached.map(settleReplyRecovery);
    assert.equal(cached.filter(m => m.state === 'incomplete').length, 3);
    const complete = runs.slice(0, 3).map((run, i) => ({ ...run, terminated: true,
      frames: [...run.frames, { seq: 2, type: 'done', text: `Answer ${i + 1}`, at: clock + 40 + i }] }));
    applyHead({ ...cachedSnapshot, runs: [complete[0]!, linkedReport(10), complete[1]!, linkedReport(20), complete[2]!, newer] });
    await applying;
    cached = cached.map(settleReplyRecovery);
    assert.deepEqual(cached.map(m => m.id), ids);
    assert.deepEqual(cached.filter(m => m.role === 'lucid').map(m => [m.text, m.state]), [
      ['Answer 1', 'done'], ['Worker 10', 'done'], ['Answer 2', 'done'],
      ['Worker 20', 'done'], ['Answer 3', 'done'], ['Newer answer', 'done'],
    ]);
  });
}

test('restored queue rows keep the same action restriction as live rows', () => {
  const messages = workerRunMessages({ requestId: request(12), prompt: 'Read the report', terminated: false,
    frames: [{ seq: 1, type: 'queue_state', state: 'queued', separateTurn: 'scheduled-task' }] });
  assert.equal(messages.find(message => message.state === 'queued')?.separateTurn, 'scheduled-task');
});

test('phone queue controls can send a waiting human message into a running agent reply', () => {
  const linked = request(14), queued = request(15), continuationOf = request(13);
  const prompt = `Another agent replied: "Reviewer", request ${continuationOf}.`;
  const messages = workerHistory({ workers: [], runs: [
    { requestId: linked, prompt, terminated: false, agentHandoff: { sender: 'Lucidity', message: prompt, continuationOf },
      frames: [{ seq: 1, type: 'queue_state', state: 'running' }] },
    { requestId: queued, prompt: 'Use this new instruction', terminated: false,
      frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] },
  ] }, []);
  const active = messages.find(message => message.state === 'streaming');
  assert.equal(active?.requestId, linked);
  assert.ok(active && !active.observed);
  const id = messages.find(message => message.state === 'queued')!.id;
  assert.equal(canSteerQueued(messages, id), true);
  const settled = transcriptMessages(settleQueuedMessage(messages, id, 'steer'));
  assert.deepEqual(settled.filter(message => message.requestId === queued).map(message => [message.text, message.steering?.targetId]),
    [['Use this new instruction', linked]]);
});

test('reports delivered during a turn precede a promoted prompt and its answer before and after reconnect', () => {
  const followup = { requestId: request(12), prompt: 'Correction', terminated: false, frames: [
    { seq: 1, type: 'accepted', at: clock + 12 }, { seq: 2, type: 'queue_state', state: 'queued', at: clock + 12 },
  ] };
  const reports = [linkedReport(20), linkedReport(15)];
  let cached = workerHistory({ workers: [], runs: [followup, ...reports] }, []);
  assert.deepEqual(transcriptMessages(cached).map(m => m.text), ['Worker 15', 'Worker 20']);
  const promoted = { seq: 3, type: 'queue_state', state: 'running', at: clock + 25 };
  const live = cached.map(m => m.id === `${request(12)}:reply`
    ? { ...applyTranscriptTiming(m, promoted), text: 'Reply', state: 'streaming' as const } : m);
  assert.deepEqual(transcriptMessages(live).map(m => m.text), ['Worker 15', 'Worker 20', 'Correction', 'Reply']);
  const running = { ...followup, frames: [...followup.frames,
    promoted, { seq: 4, type: 'delta', text: 'Reply', at: clock + 28 },
  ] };
  for (const run of [running, { ...running, terminated: true, frames: [...running.frames, { seq: 5, type: 'done', text: 'Reply' }] }, followup]) {
    cached = workerHistory({ workers: [], runs: [run, ...reports] }, JSON.parse(JSON.stringify(cached)));
    const rows = transcriptMessages(cached);
    assert.deepEqual(rows.map(m => m.text), ['Worker 15', 'Worker 20', 'Correction', 'Reply']);
    assert.deepEqual(rows.slice(2).map(m => m.id), [`${request(12)}:user`, `${request(12)}:reply`]);
  }
});

test('a delayed receipt and archive page keep linked reports before a steered correction', async () => {
  const pages = new HistoryPages();
  const upload = { id: request(50), name: 'Queued.png', mediaType: 'image/png', size: 5, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const parent = { requestId: request(5), prompt: 'Start', terminated: false, frames: [
    { seq: 1, type: 'queue_state', state: 'running', at: clock + 5 },
    { seq: 2, type: 'delta', text: 'Before', at: clock + 10 },
  ] };
  const queued = { requestId: request(12), prompt: 'Correction', terminated: false, attachments: [upload], frames: [
    { seq: 1, type: 'queue_state', state: 'queued', at: clock + 12 },
  ] };
  const report = linkedReport(20);
  let cached = workerHistory({ workers: [], runs: [parent, queued, report] }, [], 'mac');
  assert.equal(activityAfterLinkedReports(transcriptMessages(cached))?.id, `${parent.requestId}:reply`);
  cached = cached.map(m => m.requestId === parent.requestId && m.role === 'lucid' ? interruptTurn(m) : m);
  assert.equal(activityAfterLinkedReports(transcriptMessages(cached))?.state, 'interrupted');
  cached = settleQueuedMessage(cached, `${queued.requestId}:reply`, 'steer', clock + 25);
  const anchored = { ...parent, steering: [{ id: queued.requestId, prompt: queued.prompt, attachments: [upload], afterSeq: 2 }],
    frames: [...parent.frames, { seq: 3, type: 'delta', text: 'Reply', at: clock + 28 }] };
  const receipt = { ...queued, terminated: true, frames: [...queued.frames,
    { seq: 2, type: 'cancelled', queueAction: 'steer', at: clock + 25 },
  ] };
  const expected = ['Start', 'Before', 'Worker 15', 'Worker 20', 'Correction', 'Reply'];
  let resolveOlder!: (snapshot: Parameters<typeof workerHistory>[0]) => void;
  const older = new Promise<Parameters<typeof workerHistory>[0]>(resolve => { resolveOlder = resolve; });
  const apply = (snapshot: Parameters<typeof workerHistory>[0]) => { cached = workerHistory(snapshot, cached, 'mac'); };
  const command = { action: 'history' as const, repoId: 'repo', checkout: true };
  // A head observed before the anchor must not resurrect the queued copy.
  apply({ workers: [], runs: [parent, queued, report] });
  assert.equal(transcriptMessages(cached).filter(m => m.text === 'Correction').length, 1);
  pages.update('mac/main', { workers: [], runs: [anchored, report], nextBefore: parent.requestId }, () => older, command, apply, () => true);
  const loading = pages.loadOlder('mac/main');
  resolveOlder({ workers: [], runs: [receipt, linkedReport(15), parent, report] });
  await loading;
  const rows = transcriptMessages(cached);
  assert.deepEqual(rows.map(m => m.text), expected);
  assert.equal(new Set(rows.map(m => m.id)).size, rows.length);
  assert.equal(rows[4]?.attachmentRequestId, queued.requestId);
  assert.equal(rows[4]?.attachmentComputerId, 'mac');
  assert.equal(rows[4]?.id, `${queued.requestId}:user`);
  assert.equal(activityAfterLinkedReports(rows), undefined, 'after the correction activity stays inline');
  const provisional = workerHistory({ workers: [], runs: [anchored, queued, linkedReport(15), report] }, [], 'mac');
  assert.deepEqual(transcriptMessages(provisional).map(m => m.text), expected, 'the anchor precedes the late receipt');
  assert.deepEqual(transcriptMessages(workerHistory({ workers: [], runs: [anchored, receipt, linkedReport(15), report] }, [], 'mac')).map(m => m.text), expected);
});

test('linked completions survive history refresh as a single display-only reply', () => {
  const text = 'Worker · Reply received\n\nChecked.';
  const report = { requestId: '01900000-0000-7000-8000-000000000008', prompt: '', frames: [{ type: 'done', seq: 1, text }], terminated: true,
    linkedCompletion: { handoffId: '01900000-0000-7000-8000-000000000007' } };
  const snapshot = { workers: [], runs: [report] };
  const messages = workerHistory(snapshot, workerHistory(snapshot, []));
  assert.deepEqual(messages, [{ id: `${report.requestId}:handoff-completion`, role: 'lucid', requestId: report.requestId,
    linkedAgentReply: true, linkedAgentHandoffId: report.linkedCompletion.handoffId, text, state: 'done' }]);
});

test('history refresh preserves idle placement through queued receipts, restart and explicit holds', () => {
  const requestId = 'idle';
  const run = { requestId, prompt: 'Fix it', terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'queued' }] };
  let cached: AskMessage[] = [
    { id: 'prompt', requestId, role: 'user', text: 'Fix it', images: [{ uri: 'file:///photo.jpg' }] },
    createSendingTurn('reply', requestId, []),
  ];
  for (let refresh = 0; refresh < 3; refresh++) {
    cached = workerHistory({ workers: [], runs: [run] }, JSON.parse(JSON.stringify(cached)));
    assert.deepEqual(transcriptMessages(cached), cached);
    assert.equal(isQueuedTurn(cached[1]), false);
    assert.equal(cached[1]?.lastSeq, 1);
    assert.equal(cached[1]?.state, 'queued');
    assert.deepEqual(cached[0]?.images, [{ uri: 'file:///photo.jpg' }]);
  }
  const held = workerRunMessages({ ...run, frames: [...run.frames,
    { seq: 2, type: 'queue_state', state: 'queued', blockedBy: 'uncertain' },
  ] }, cached);
  assert.equal(isQueuedTurn(held[1]), true);
  assert.deepEqual(transcriptMessages(held), []);
  assert.equal(isQueuedTurn(workerRunMessages(run)[1]), true, 'uncached remote work remains in the queue');
});

test('history refresh keeps a locally rejected attachment request before later replies', () => {
  const rejected = '01900000-0001-7000-8000-000000000001';
  const completed = '01900000-0002-7000-8000-000000000001';
  const active = '01900000-0003-7000-8000-000000000001';
  const artifact = { id: 'b'.repeat(64), path: 'Artifacts/Test.png', name: 'Test.png', size: 3, mediaType: 'image/png' };
  const snapshot = { workers: [], runs: [
    { requestId: completed, prompt: 'attach it', terminated: true, frames: [
      { seq: 1, type: 'artifact', artifact }, { seq: 2, type: 'done', text: 'Attached.' },
    ] },
    { requestId: active, prompt: 'continue', terminated: false, frames: [{ seq: 1, type: 'delta', text: 'Working' }] },
  ] };
  const failed: AskMessage[] = [
    { id: 'failed-user', requestId: rejected, role: 'user', text: 'attach it' },
    { id: 'failed-reply', requestId: rejected, role: 'lucid', text: '', state: 'error', note: 'Your computer is not connected.' },
  ];
  const durable = snapshot.runs.flatMap((run) => workerRunMessages(run));
  // Repair the order already saved by the old append-only merge as well as preserving
  // a correctly ordered cache. A rejected request has no daemon run to replace it.
  for (let cached of [[...failed, ...durable], [...durable, ...failed]]) {
    for (let refresh = 0; refresh < 3; refresh++) {
      cached = workerHistory(snapshot, cached);
      assert.deepEqual(cached.map((m) => m.requestId), [rejected, rejected, completed, completed, active, active]);
      assert.equal(cached.filter((m) => m.state === 'error').length, 1);
      assert.deepEqual(cached.flatMap((m) => m.artifacts ?? []), [artifact]);
      assert.equal(cached.at(-1)?.text, 'Working');
    }
  }
});

test('local history stays between its neighboring turns when request IDs are not time ordered', () => {
  const run = { requestId: 'later', prompt: 'continue', terminated: true, frames: [{ seq: 1, type: 'done', text: 'Done' }] };
  const local: AskMessage[] = [
    { id: 'local-user', role: 'user', text: 'offline attempt' },
    { id: 'local-reply', requestId: 'local', role: 'lucid', text: '', state: 'error' },
  ];
  const cached = [...local, ...workerRunMessages(run), { id: 'draft', role: 'user' as const, text: 'next' }];
  assert.deepEqual(workerHistory({ workers: [], runs: [run] }, cached), cached);
});

test('local rejected turns do not split a durable handoff from its question and answer', () => {
  const rejected = '01900000-0001-7000-8000-000000000001';
  const run = { requestId: '01900000-0002-7000-8000-000000000001', prompt: 'continue', terminated: true,
    handoff: { from: 'codex' as const, to: 'claude' as const }, frames: [{ seq: 1, type: 'done', text: 'Continued' }] };
  const local: AskMessage[] = [
    { id: 'local-user', role: 'user', text: 'offline attempt' },
    { id: 'local-reply', requestId: rejected, role: 'lucid', text: '', state: 'error' },
  ];
  const durable = workerRunMessages(run);
  assert.deepEqual(workerHistory({ workers: [], runs: [run] }, [...durable, ...local]), [...local, ...durable]);
});

test('attachments survive history reconstruction and replay without duplicates', () => {
  const artifact = { id: 'a'.repeat(64), path: 'Artifacts/Screen.png', name: 'Screen.png', size: 3, mediaType: 'image/png' };
  const run = { requestId: 'artifact-run', prompt: 'show it', terminated: true, frames: [
    { seq: 1, type: 'artifact', artifact },
    { seq: 2, type: 'artifact', artifact },
    { seq: 3, type: 'artifact', artifact: { ...artifact, path: '../../outside' } },
    { seq: 4, type: 'done', text: 'Attached.' },
  ] };
  const messages = workerRunMessages(run);
  assert.deepEqual(messages[1]?.artifacts, [artifact]);
  assert.deepEqual(workerHistory({ workers: [], runs: [run] }, JSON.parse(JSON.stringify(messages))), messages);
});

test('replayed worker history preserves tools, final output and what changed without duplicating the prompt', () => {
  const run = {
    requestId: 'run',
    prompt: 'fix it',
    terminated: true,
    frames: [
      { seq: 1, type: 'accepted' },
      { seq: 2, type: 'delta', text: 'Checking files' },
      { seq: 3, type: 'tool_call', name: 'Read', phase: 'start' },
      {
        seq: 4,
        type: 'code_result',
        branch: 'feature',
        diff: '+fix',
        mode: 'worktree',
      },
      { seq: 5, type: 'done', text: 'Fixed' },
    ],
  };
  const cached = workerRunMessages(run);
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages.length, 2);
  assert.equal(messages[1]?.text, 'Fixed');
  assert.equal(messages[1]?.diff, '', 'the diff text is not kept');
  assert.deepEqual(messages[1]?.changes, { added: 1, removed: 0, files: [] });
  assert.deepEqual(messages[1]?.tools, [{ name: 'Read', afterChars: 14 }]);
  assert.equal(messages[1]?.lastSeq, 5);
  assert.deepEqual(
    workerHistory({ workers: [], runs: [run] }, messages),
    messages,
  );
});

test('an older snapshot cannot replace newer live output or discard an unsent message', () => {
  const run = {
    requestId: 'run',
    prompt: 'work',
    terminated: false,
    frames: [{ seq: 1, type: 'delta', text: 'old' }],
  };
  const cached = workerRunMessages(run);
  cached[1] = { ...cached[1]!, text: 'new output', lastSeq: 2 };
  cached.push({ id: 'draft', role: 'user', text: 'next message' });
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages[1]?.text, 'new output');
  assert.equal(messages.at(-1)?.text, 'next message');
});

test('imported legacy history remains alongside subsequent durable runs', () => {
  const messages = workerHistory(
    {
      workers: [],
      legacyMessages: [{ id: 'legacy', role: 'lucid', text: 'Earlier answer' }],
      runs: [
        {
          requestId: 'new',
          prompt: 'continue',
          terminated: true,
          frames: [{ seq: 1, type: 'error', message: 'Model unavailable' }],
        },
      ],
    },
    [],
  );
  assert.equal(messages.length, 3);
  assert.equal(messages[0]?.text, 'Earlier answer');
  assert.equal(messages[2]?.state, 'error');
  assert.equal(messages[2]?.note, 'Model unavailable');
});


test('a replayed handoff stays before its turn and does not switch providers again', async () => {
  const { pendingSwitch } = await import('./providerHandoff');
  const run = { requestId: 'switched', prompt: 'continue', terminated: true,
    handoff: { from: 'codex' as const, to: 'claude' as const }, frames: [{ seq: 1, type: 'done', text: 'Continued' }] };
  const cached = [{ id: 'pending', role: 'notice' as const, text: 'switch', handoff: run.handoff }, ...workerRunMessages(run).slice(1)];
  const messages = workerHistory({ workers: [], runs: [run] }, cached);
  assert.equal(messages.length, 3);
  assert.equal(messages[0]?.role, 'notice');
  assert.equal(pendingSwitch(messages), undefined);
});

test('removed queued messages stay removed and steering keeps only the correction', () => {
  for (const queueAction of ['cancel', 'steer']) {
    const run = { requestId: 'queued', prompt: 'correction', terminated: true,
      frames: [{ seq: 1, type: 'accepted' }, { seq: 2, type: 'cancelled', queueAction }] };
    const cached = [{ id: 'question', role: 'user' as const, text: 'correction', requestId: 'queued' }];
    const restored = workerHistory({ workers: [], runs: [run] }, cached);
    assert.deepEqual(restored, queueAction === 'steer' ? cached : []);
    assert.equal(workerHistory({ workers: [], runs: [run] }, []).length, queueAction === 'steer' ? 1 : 0);
  }
});

test('approval recovery keeps tool details and deduplicates a reannounced request', () => {
  const approval = { type: 'approval_request', id: 'permission', toolName: 'Shell',
    toolInput: { command: 'git status' }, cwd: '/repo' };
  const [_, message] = workerRunMessages({ requestId: 'run', prompt: 'inspect', terminated: false,
    frames: [{ ...approval, seq: 1 }, { ...approval, seq: 2 }] });
  assert.deepEqual(message?.approvals, [{ id: 'permission', requestId: 'run', toolName: 'Shell',
    toolInput: { command: 'git status' }, cwd: '/repo' }]);
});

test('history retains an uncertain execution outcome and its review instruction', () => {
  const messages = workerRunMessages({ requestId: 'crashed', prompt: 'change a file', terminated: true,
    frames: [{ type: 'error', seq: 3, code: 'interrupted_unknown', message: 'Review its work before continuing.' }] });
  assert.equal(messages[1]?.state, 'error');
  assert.equal(messages[1]?.errorCode, 'interrupted_unknown');
  assert.equal(messages[1]?.note, 'Review its work before continuing.');
});


test('reconnect retains held follow-ups and discards expired approvals on uncertain turns', () => {
  const unknown = workerRunMessages({ requestId: 'original', prompt: 'edit', terminated: true, frames: [
    { seq: 1, type: 'approval_request', id: 'approval', toolName: 'Bash' },
    { seq: 2, type: 'error', code: 'interrupted_unknown', message: 'Review first' },
  ] });
  assert.equal(unknown[1]?.approvals, undefined);
  assert.equal(unknown[1]?.errorCode, 'interrupted_unknown');
  const held = workerRunMessages({ requestId: 'followup', prompt: 'publish', terminated: false, frames: [
    { seq: 1, type: 'queue_state', state: 'queued', blockedBy: 'original', message: 'Held for review' },
  ] });
  assert.equal(held[1]?.state, 'queued');
  assert.equal(held[1]?.blockedBy, 'original');
  assert.equal(held[1]?.note, 'Held for review');
});

test('history refresh retains the point where an acknowledged correction entered a response', async () => {
  const { anchorSteering, transcriptMessages } = await import('./chat-transcript');
  const run = { requestId: 'active', prompt: 'Build it', terminated: true, frames: [
    { seq: 1, type: 'delta', text: 'Before. After.' },
    { seq: 2, type: 'done', text: 'Finished.' },
  ] };
  const active: AskMessage = { id: 'reply', role: 'lucid', requestId: 'active', state: 'streaming', text: 'Before.' };
  const correction = anchorSteering({ id: 'correction', role: 'user', text: 'Change direction' }, active);
  let cached: AskMessage[] = [{ id: 'question', role: 'user', text: 'Build it', requestId: 'active' }, active, correction];
  for (let i = 0; i < 3; i++) {
    cached = workerHistory({ workers: [], runs: [run] }, cached);
    const visible = transcriptMessages(cached);
    assert.deepEqual(visible.map(m => m.text), ['Build it', 'Before.', 'Change direction', 'Finished.']);
    assert.equal(visible.at(-1)?.log, ' After.');
  }
});

test('progress notices update separately from model text and survive history reconstruction', () => {
  const progress = { state: 'uncertain', detail: 'Still running.', assessment: 'A build may be in progress.', checkedAt: 2000, lastActivityAt: 1000 };
  const run = { requestId: 'long', prompt: 'Build it', terminated: false, frames: [
    { seq: 1, type: 'delta', text: 'Building' },
    { seq: 2, type: 'coding_progress', progress: { ...progress, state: 'checking' } },
    { seq: 3, type: 'coding_progress', progress },
  ] };
  const messages = workerRunMessages(run);
  assert.equal(messages.length, 2);
  assert.equal(messages[1].text, 'Building');
  assert.deepEqual(messages[1].progress, progress);
  assert.equal(messages[1].state, 'streaming');
  assert.deepEqual(workerRunMessages(run, messages), messages);
  const completed = workerRunMessages({ ...run, terminated: true, frames: [...run.frames, { seq: 4, type: 'done', text: 'Built' }] });
  assert.equal(completed[1].state, 'done');
  assert.deepEqual(completed[1].progress, progress);
  assert.equal(completed[1].text, 'Built');
});

test('history restores active compaction and clears it when the turn finishes', () => {
  const run = { requestId: 'turn', prompt: 'Continue', terminated: false, frames: [
    { seq: 1, type: 'queue_state', state: 'running' },
    { seq: 2, type: 'compaction', phase: 'start' },
  ] };
  assert.equal(workerRunMessages(run).at(-1)?.compacting, true);
  assert.equal(workerRunMessages({ ...run, frames: [...run.frames, { seq: 3, type: 'compaction', phase: 'end' }] }).at(-1)?.compacting, false);
  assert.equal(workerRunMessages({ ...run, terminated: true, frames: [...run.frames, { seq: 3, type: 'done', text: 'Done' }] }).at(-1)?.compacting, false);
});

test('history restores execution timing including compaction and the saved final duration', () => {
  const frames = [
    { seq: 1, type: 'queue_state', state: 'queued', at: 1_000 },
    { seq: 2, type: 'queue_state', state: 'running', at: 10_000 },
    { seq: 3, type: 'compaction', phase: 'start', at: 20_000 },
    { seq: 4, type: 'done', text: 'Done', at: 70_000 },
  ];
  const reply = workerRunMessages({ requestId: 'turn', prompt: 'Continue', terminated: true, frames }).at(-1)!;
  assert.equal(reply.startedAt, 10_000);
  assert.equal(reply.finishedAt, 70_000);
});


test('handoffs replace cached wrappers while keeping their existing queue and reply states', () => {
  const agentHandoff = { sender: 'Main checkout', message: 'Review the change.' };
  const run = { requestId: 'handoff', prompt: 'Canonical execution instructions', agentHandoff, terminated: false, frames: [] as Record<string, unknown>[] };
  const cached: AskMessage[] = [{ id: 'cached', requestId: run.requestId, role: 'user', text: run.prompt }];
  const waiting = workerRunMessages(run, cached);
  assert.equal(waiting[0]?.id, 'cached');
  assert.equal(waiting[0]?.text, agentHandoff.message);
  assert.deepEqual(waiting[1]?.agentHandoff, agentHandoff);
  assert.equal(transcriptMessages(waiting).length, 0);
  for (const type of ['delta', 'done', 'error', 'cancelled']) {
    const messages = workerRunMessages({ ...run, terminated: type !== 'delta', frames: [{ seq: 1, type, text: 'Reply' }] }, waiting);
    assert.deepEqual(transcriptMessages(messages)[0]?.agentHandoff, agentHandoff);
    assert.equal(messages[1]?.state, type === 'delta' ? 'streaming' : type);
  }
  assert.equal(workerRunMessages({ ...run, agentHandoff: undefined }, [])[0]?.agentHandoff, undefined);
});

test('remote live instructions replay at their saved boundaries with final output below them', () => {
  const run = { requestId: 'run', prompt: 'Start', terminated: false, steering: [
    { id: 'second', prompt: 'Second correction', afterSeq: 4 },
    { id: 'first', prompt: 'First correction', afterSeq: 2 },
  ], frames: [
    { seq: 1, type: 'delta', text: 'Before' },
    { seq: 2, type: 'tool_call', phase: 'start', name: 'Read' },
    { seq: 3, type: 'delta', text: 'Between' },
    { seq: 4, type: 'tool_call', phase: 'start', name: 'Write' },
    { seq: 5, type: 'delta', text: 'After' },
  ] };
  let cached: AskMessage[] = [];
  for (let refresh = 0; refresh < 3; refresh++) {
    cached = workerHistory({ workers: [], runs: [run] }, cached);
    const visible = transcriptMessages(cached);
    assert.deepEqual(visible.map(m => m.text), ['Start', 'Before', 'First correction', 'Between', 'Second correction', 'After']);
    assert.deepEqual(visible[1].tools, [{ name: 'Read', afterChars: 6 }]);
    assert.deepEqual(visible[3].tools, [{ name: 'Write', afterChars: 7 }]);
    assert.equal(cached.find(m => m.requestId === 'first')?.steering?.targetId, 'run');
  }
  const completed = workerHistory({ workers: [], runs: [{ ...run, terminated: true,
    frames: [...run.frames, { seq: 6, type: 'done', text: 'Finished' }],
  }] }, cached);
  const visible = transcriptMessages(completed);
  assert.equal(visible.at(-1)?.text, 'Finished');
  assert.equal(visible.at(-1)?.log, 'After');
});

test('steering refresh preserves local images and removes the original queued copy', () => {
  const run = { requestId: 'run', prompt: 'Start', terminated: false,
    steering: [{ id: 'correction', prompt: 'Keep this', afterSeq: 1 }],
    frames: [{ seq: 1, type: 'delta', text: 'Before' }, { seq: 2, type: 'delta', text: 'After' }] };
  const queued = { requestId: 'correction', prompt: 'Keep this', terminated: true,
    frames: [{ seq: 1, type: 'cancelled', queueAction: 'steer' }] };
  for (const legacy of [false, true]) {
    const local: AskMessage = { id: 'local', requestId: legacy ? undefined : 'correction', role: 'user', text: 'Keep this',
      images: [{ uri: 'file:///kept.png' }], steering: { targetId: 'run', beforeText: 'Before', beforeTools: [] } };
    const messages = workerHistory({ workers: [], runs: [run, queued] }, [...workerRunMessages({ ...run, steering: [] }), local]);
    assert.deepEqual(transcriptMessages(messages).map(m => m.text), ['Start', 'Before', 'Keep this', 'After']);
    assert.deepEqual(messages.find(m => m.id === 'local')?.images, local.images);
    assert.deepEqual(workerHistory({ workers: [], runs: [run, queued] }, messages), messages);
  }
});

test('a stale history read preserves newer live output and does not duplicate a local correction', () => {
  const run = { requestId: 'run', prompt: 'Start', terminated: false,
    steering: [{ id: 'correction', prompt: 'Change it', afterSeq: 1 }],
    frames: [{ seq: 1, type: 'delta', text: 'Before' }] };
  const cached: AskMessage[] = [
    { id: 'question', requestId: 'run', role: 'user', text: 'Start' },
    { id: 'reply', requestId: 'run', role: 'lucid', text: 'BeforeAfter', state: 'streaming', lastSeq: 2 },
    { id: 'local', requestId: 'correction', role: 'user', text: 'Change it', steering: { targetId: 'run', beforeText: 'Before', beforeTools: [] } },
  ];
  assert.deepEqual(transcriptMessages(workerHistory({ workers: [], runs: [run] }, cached)).map(m => m.text),
    ['Start', 'Before', 'Change it', 'After']);
});

test('a correction cannot consume the separate user message immediately before it', () => {
  const run = { requestId: 'run', prompt: 'Start', terminated: false,
    steering: [{ id: 'correction', prompt: 'Change it', afterSeq: 0 }], frames: [] };
  const separate: AskMessage = { id: 'separate', role: 'user', text: 'Keep my other message' };
  const correction: AskMessage = { id: 'local', requestId: 'correction', role: 'user', text: 'Change it',
    steering: { targetId: 'run', beforeText: '', beforeTools: [] } };
  for (const legacy of [false, true]) {
    const messages = workerHistory({ workers: [], runs: [run], legacyMessages: legacy ? [{ ...separate }, { ...correction }] : [] },
      legacy ? [] : [separate, correction]);
    assert.equal(messages.filter(m => m.id === 'separate').length, 1);
    assert.equal(messages.filter(m => m.text === 'Change it').length, 1);
  }
});

test('daemon attachments survive cold history restore, duplicate delivery and tombstones', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'screen.jpg', mediaType: 'image/jpeg', size: 5, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const run = { requestId: '01900000-0000-7000-8000-000000000099', prompt: 'Look', attachments: [attachment], terminated: true, frames: [
    { seq: 1, type: 'attachment', attachment: { ...attachment, origin: 'generated' } },
    { seq: 2, type: 'attachment', attachment: { ...attachment, origin: 'generated', deleted: true } },
    { seq: 3, type: 'done', text: '' },
  ] };
  let history = workerHistory({ workers: [], runs: [run] }, [], 'mac');
  for (let i = 0; i < 3; i++) history = workerHistory({ workers: [], runs: [run] }, JSON.parse(JSON.stringify(history)), 'mac');
  assert.equal(history.length, 2); assert.deepEqual(history[0].attachments, [attachment]);
  assert.equal(history[1].attachments?.length, 1); assert.equal(history[1].attachments?.[0].deleted, true);
  assert.equal(history[0].attachmentComputerId, 'mac'); assert.equal(history[1].attachmentComputerId, 'mac');
});

test('older acceptance frames cannot restore deleted incoming attachments', () => {
  const attachment = { id: '0192f3a0-0000-7000-8000-000000000001', name: 'photo.jpg', mediaType: 'image/jpeg', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const result = workerRunMessages({ requestId: '0192f3a0-0000-7000-8000-00000000abcd', prompt: 'Look', terminated: true,
    attachments: [{ ...attachment, deleted: true }], frames: [{ type: 'accepted', seq: 1, attachments: [attachment] }, { type: 'done', seq: 2, text: 'Done' }] });
  assert.equal(result[0]?.attachments?.[0]?.deleted, true);
});

test('steering attachments read with the owning parent turn after restoring history', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'screen.jpg', mediaType: 'image/jpeg', size: 5, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const messages = workerHistory({ workers: [], runs: [{ requestId: 'parent', prompt: 'Start', terminated: true,
    steering: [{ id: 'steer', prompt: 'Use this', attachments: [attachment], afterSeq: 1 }],
    frames: [{ type: 'delta', seq: 1, text: 'Before' }, { type: 'done', seq: 2, text: 'After' }] }] }, [], 'mac');
  const correction = messages.find(message => message.requestId === 'steer');
  assert.deepEqual(correction?.attachments, [attachment]);
  assert.equal(correction?.attachmentRequestId, 'parent');
  assert.equal(correction?.attachmentComputerId, 'mac');
});

test('a stale history snapshot cannot restore cached deletion tombstones', () => {
  const attachment = { id: '01900000-0000-7000-8000-000000000088', name: 'file.txt', mediaType: 'text/plain', size: 3, sha256: 'a'.repeat(64), origin: 'upload' as const };
  const run = { requestId: 'turn', prompt: 'Look', attachments: [attachment], terminated: true,
    frames: [{ type: 'attachment', seq: 1, attachment }, { type: 'done', seq: 2, text: '' }] };
  const deleted = workerHistory({ workers: [], runs: [{ ...run, attachments: [{ ...attachment, deleted: true }], frames: [{ ...run.frames[0], attachment: { ...attachment, deleted: true } }, run.frames[1]] }] }, [], 'mac');
  const restored = workerHistory({ workers: [], runs: [run] }, deleted, 'mac');
  assert.equal(restored[0].attachments?.[0].deleted, true);
  assert.equal(restored[1].attachments?.[0].deleted, true);
});

test('history keeps a provider failure for its hint and Details', () => {
  const detail = '{"error":{"message":"Model unavailable","code":"model_not_found"}}';
  const messages = workerRunMessages({ requestId: 'failed', prompt: 'hi', terminated: true,
    frames: [{ type: 'error', seq: 1, message: 'Model unavailable', kind: 'model_unavailable', detail, provider: 'codex' }] });
  assert.deepEqual(messages[1]?.failure, { kind: 'model_unavailable', detail, provider: 'codex' });
  const unknown = workerRunMessages({ requestId: 'odd', prompt: 'hi', terminated: true,
    frames: [{ type: 'error', seq: 1, message: 'Failed', kind: 'invented' }] });
  assert.equal(unknown[1]?.failure, undefined);
});

test('evicting raw pages preserves daemon admission order before the retained cursor', async () => {
  const pages = new HistoryPages(1, 3);
  // UUID time deliberately disagrees with the daemon's admission order.
  const runs = [70, 30, 12, 55, 3, 40, 22, 1].map((tick, index) => ({
    requestId: request(tick), prompt: `Turn ${index}`, terminated: true,
    frames: [{ seq: 1, type: 'done', text: `Reply ${index}` }],
  }));
  const command = { action: 'history' as const, repoId: 'repo', workerId: 'worker' };
  let cached: AskMessage[] = [];
  const read = async ({ before }: import('@lucidity/shared').WorkspaceCommand) => {
    const end = before ? runs.findIndex(run => run.requestId === before) : runs.length;
    return { workers: [], runs: runs.slice(end - 1, end), nextBefore: end > 1 ? runs[end - 1]!.requestId : undefined };
  };
  const refresh = async () => pages.update('mac/worker', await read(command), read, command,
    (snapshot, retained) => { cached = workerHistory(snapshot, cached, 'mac', retained); }, () => true);
  await refresh();
  for (let index = 6; index >= 0; index--) {
    await pages.loadOlder('mac/worker');
    await refresh();
    assert.deepEqual(cached.filter(message => message.role === 'user').map(message => message.text),
      runs.slice(index).map(run => run.prompt));
  }
});

test('reopening a conversation restores why its queue is held', () => {
  const run = (tick: number, frame: Record<string, unknown>) => ({ requestId: request(tick), prompt: `Prompt ${tick}`,
    terminated: false, frames: [{ seq: 1, type: 'queue_state', state: 'queued', at: clock + tick, ...frame }] });
  const summary = (...frames: Record<string, unknown>[]) => {
    const messages = workerHistory({ workers: [], runs: frames.map((frame, i) => run(i + 1, frame)) }, [], 'mac');
    const queued = messages.filter(isQueuedTurn);
    const { resumeId, ...rest } = queueSummary(queued);
    return { ...rest, resumable: resumeId !== undefined };
  };

  assert.deepEqual(summary({ waiting: 'connection', message: 'Waiting for internet.' }),
    { title: '1 waiting for internet', reason: 'Waiting for internet.', resumable: false });
  // A day without a connection pauses the queue while the message is still marked as waiting.
  assert.deepEqual(summary({ paused: true, waiting: 'connection', message: 'Not sent.' }, { paused: true }),
    { title: '2 paused', reason: 'Not sent.', resumable: true });
  // Paused from Desktop: no sentence comes with it.
  assert.deepEqual(summary({ paused: true }), { title: '1 paused', reason: undefined, resumable: true });
  // Held for review keeps its own line on the row.
  assert.deepEqual(summary({ blockedBy: request(9), message: 'Held for review.' }),
    { title: '1 queued', reason: undefined, resumable: false });
});

test('a message sent while idle moves to the queue once the computer holds it', () => {
  const turn = createSendingTurn('lucid', request(1), []);
  assert.equal(isQueuedTurn({ ...turn, state: 'queued' }), false);
  assert.equal(isQueuedTurn({ ...turn, state: 'queued', waiting: true }), true);
  assert.equal(isQueuedTurn({ ...turn, state: 'queued', paused: true }), true);
  assert.equal(isQueuedTurn({ ...turn, state: 'streaming', paused: true }), false);
});
