import test from 'node:test';
import assert from 'node:assert/strict';
import { healLanes, queuedWorkerMessages, CUT_OFF_NOTE, LOST_DETAIL } from './worktreeHeal.js';
import { transcriptMessages } from './chat-transcript.js';
import type { WorkerLane } from '@/hooks/useWorktrees';

// What a relaunch does to the board. The daemon outlives the app, so these lanes describe work
// that may well still be happening on the Mac while the phone holds a saved snapshot of it and
// no way to hear another frame. Everything here is about the board never claiming to know
// something it doesn't: no bubble left spinning, no Stop wired to a dead turn, and no lane
// reporting a result the phone never actually received.

function lane(over: Partial<WorkerLane> = {}): WorkerLane {
  return {
    workerId: 'w-1',
    repoId: 'repo-1',
    title: 'CSV export',
    brief: 'Add a CSV export to the reports page',
    status: 'working',
    messages: [],
    ...over,
  };
}

test('a run we stopped hearing about needs the user, and says why', () => {
  const out = healLanes({ 'w-1': lane({ status: 'working' }) });
  assert.equal(out['w-1']!.status, 'blocked');
  assert.equal(out['w-1']!.detail, LOST_DETAIL);
});

test('queued counts as running — the daemon owns it and we still hear nothing', () => {
  const out = healLanes({ 'w-1': lane({ status: 'queued' }) });
  assert.equal(out['w-1']!.status, 'blocked');
});

test('a settled lane keeps its own status and detail', () => {
  const out = healLanes({
    'w-1': lane({ status: 'review', detail: 'Scoped only' }),
    'w-2': lane({ workerId: 'w-2', status: 'failed', detail: 'git push rejected' }),
  });
  assert.equal(out['w-1']!.status, 'review');
  assert.equal(out['w-1']!.detail, 'Scoped only');
  assert.equal(out['w-2']!.status, 'failed');
  assert.equal(out['w-2']!.detail, 'git push rejected');
});

test('a bubble frozen mid-stream settles as cut off, keeping what it did say', () => {
  const out = healLanes({
    'w-1': lane({
      messages: [
        { id: 'a', role: 'user', text: 'add the export' },
        { id: 'b', role: 'lucid', text: 'Reading the reports page', state: 'streaming' },
      ],
    }),
  });
  assert.deepEqual(out['w-1']!.messages, [
    { id: 'a', role: 'user', text: 'add the export' },
    {
      id: 'b',
      role: 'lucid',
      text: 'Reading the reports page',
      state: 'incomplete',
      note: CUT_OFF_NOTE,
    },
  ]);
});

test('computer-owned queued and active messages retain their receipts for recovery after relaunch', () => {
  const messages: WorkerLane['messages'] = [
    {
      id: 'a',
      role: 'lucid',
      text: 'Working',
      state: 'streaming',
      requestId: 'active',
      lastSeq: 8,
    },
    { id: 'b', role: 'user', text: 'Next change' },
    { id: 'c', role: 'lucid', text: '', state: 'queued', requestId: 'waiting', lastSeq: 1 },
  ];
  const recovered = healLanes({ 'w-1': lane({ messages }) })['w-1']!.messages;
  assert.equal(recovered[0]?.state, 'interrupted');
  assert.equal(recovered[0]?.lastSeq, 8);
  assert.equal(recovered[2]?.state, 'queued');
  assert.equal(recovered[2]?.requestId, 'waiting');
  assert.equal(recovered[2]?.lastSeq, 1);
  assert.deepEqual(
    transcriptMessages(recovered).map((message) => message.id),
    ['a']
  );
});

test('a bubble that streamed nothing is dropped, and the prompt above it survives', () => {
  const out = healLanes({
    'w-1': lane({
      messages: [
        { id: 'a', role: 'user', text: 'add the export' },
        { id: 'b', role: 'lucid', text: '', state: 'streaming' },
      ],
    }),
  });
  assert.deepEqual(out['w-1']!.messages, [{ id: 'a', role: 'user', text: 'add the export' }]);
});

test('worker restart retains expired receipts without reopening their short-lived output pulls', () => {
  const now = Date.UTC(2026, 10, 21);
  const message = { id: 'old', requestId: 'receipt', startedAt: now - 48 * 60 * 60_000,
    role: 'lucid' as const, state: 'interrupted' as const, text: 'Saved partial', lastSeq: 3 };
  const out = healLanes({ 'w-1': lane({ messages: [message] }) }, now);
  assert.deepEqual(out['w-1']!.messages, [{ ...message, state: 'incomplete' }]);
});

test('a bubble with only tool calls is a body too', () => {
  const out = healLanes({
    'w-1': lane({
      messages: [
        {
          id: 'b',
          role: 'lucid',
          text: '',
          state: 'streaming',
          tools: [{ name: 'Read', afterChars: 0 }],
        },
      ],
    }),
  });
  assert.equal(out['w-1']!.messages.length, 1);
  assert.equal(out['w-1']!.messages[0]!.state, 'incomplete');
});

test('an attachment-only interrupted reply remains visible after relaunch', () => {
  const artifact = { id: 'a'.repeat(64), path: 'Artifacts/output.pdf', name: 'output.pdf', size: 20, mediaType: 'application/pdf' };
  const out = healLanes({ 'w-1': lane({ messages: [
    { id: 'file', role: 'lucid', text: '', state: 'streaming', artifacts: [artifact] },
  ] }) });
  const visible = transcriptMessages(out['w-1']!.messages);
  assert.equal(visible.length, 1);
  assert.deepEqual(visible[0]!.artifacts, [artifact]);
  assert.equal(visible[0]!.state, 'incomplete');
});

test('settled bubbles are left exactly as they were', () => {
  const messages: WorkerLane['messages'] = [
    { id: 'a', role: 'user', text: 'add the export' },
    { id: 'b', role: 'lucid', text: 'Done.', state: 'done', diff: 'diff --git a b' },
    { id: 'c', role: 'lucid', text: 'Stopped.', state: 'cancelled' },
  ];
  const out = healLanes({ 'w-1': lane({ status: 'review', messages }) });
  assert.deepEqual(out['w-1']!.messages, messages);
});

test('every in-flight flag comes back false', () => {
  const out = healLanes({
    'w-1': lane({ status: 'review', sending: true, turnId: 'req-9' }),
  });
  assert.equal(out['w-1']!.sending, false);
  assert.equal(out['w-1']!.turnId, undefined);
});

test('what the worker is, and what it produced, survives', () => {
  const out = healLanes({
    'w-1': lane({
      status: 'review',
      resume: 'sess-abc',
      branch: 'wt/repo-1/w-1',
      diff: 'diff --git a b',
      diffStat: { added: 12, removed: 3, files: 2 },
      prUrl: 'https://github.com/o/r/pull/1',
    }),
  });
  const healed = out['w-1']!;
  // `resume` above all: losing it is the sibling bug, where the first thing you say to a
  // restored worker gets answered by a session that never saw its brief.
  assert.equal(healed.resume, 'sess-abc');
  assert.equal(healed.branch, 'wt/repo-1/w-1');
  assert.equal(healed.diff, 'diff --git a b');
  assert.deepEqual(healed.diffStat, { added: 12, removed: 3, files: 2 });
  assert.equal(healed.prUrl, 'https://github.com/o/r/pull/1');
  assert.equal(healed.title, 'CSV export');
  assert.equal(healed.repoId, 'repo-1');
});

test('an empty board heals to an empty board', () => {
  assert.deepEqual(healLanes({}), {});
});

test('a lane off disk without its chat degrades instead of throwing', () => {
  // Not reachable from the current save shape, but this reads a file we may not have written.
  // A throw escapes into the hydrate effect, and the board would then never persist again.
  const broken = { 'w-1': { ...lane(), messages: undefined } } as unknown as Record<
    string,
    WorkerLane
  >;
  const out = healLanes(broken);
  assert.deepEqual(out['w-1']!.messages, []);
  assert.equal(out['w-1']!.title, 'CSV export');
});

test('queued worker input survives a restart as an explicit unsent message without losing provider affinity', () => {
  const original = lane({
    resume: 'provider-session',
    messages: [{ id: 'live', role: 'lucid', text: 'working', state: 'streaming' }],
  });
  const queued = queuedWorkerMessages([{ id: 'next', repoId: 'repo-1', prompt: 'next change' }]);
  const snapshot = JSON.parse(
    JSON.stringify({ 'w-1': { ...original, messages: [...original.messages, ...queued] } })
  );
  const restored = healLanes(snapshot)['w-1']!;
  assert.equal(
    original.messages.length,
    1,
    'the active reply buffer did not absorb the queued bubble'
  );
  assert.equal(restored.resume, 'provider-session');
  assert.equal(restored.messages.at(-2)!.text, 'next change');
  assert.equal(restored.messages.at(-1)!.state, 'error');
  assert.match(restored.messages.at(-1)!.note!, /not sent/);
  assert.ok(
    !restored.messages.some(
      (message) => message.state === 'queued' || message.state === 'streaming'
    )
  );
});
