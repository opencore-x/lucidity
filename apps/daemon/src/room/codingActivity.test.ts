import assert from 'node:assert/strict';
import test from 'node:test';
import { CodingActivitySnapshotSchema, type CodingActivitySnapshot } from '@lucidity/shared';
import { CodingActivityTracker } from './codingActivity.js';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
test('concurrent worktrees retain identity, prioritize approvals, and never publish private content', () => {
  const snapshots: CodingActivitySnapshot[] = [];
  const tracker = new CodingActivityTracker('computer', s => snapshots.push(s), () => 100);
  tracker.begin({ id: id(1), repoId: 'app', workerId: id(10) }, 'Widgets');
  tracker.begin({ id: id(2), repoId: 'app', workerId: id(20) }, 'Notifications');
  tracker.receive({ type: 'tool_call', requestId: id(2), name: 'Bash', phase: 'start', toolInput: 'secret' });
  tracker.receive({ type: 'approval_request', requestId: id(1), id: 'approval', toolInput: 'secret' });
  assert.equal(snapshots.at(-1)!.sessions[0]!.phase, 'needs_input');
  assert.equal(snapshots.at(-1)!.sessions[1]!.phase, 'command');
  tracker.receive({ type: 'delta', requestId: id(1), text: 'secret' });
  tracker.receive({ type: 'done', requestId: id(2), text: 'secret' });
  assert.equal(snapshots.at(-1)!.sessions[1]!.phase, 'reply_ready');
  assert.ok(!JSON.stringify(snapshots).includes('secret'));
  for (const snapshot of snapshots) CodingActivitySnapshotSchema.parse(snapshot);
});
test('resolved approvals, superseded turns, expiry and reconnect snapshots are deterministic', () => {
  let now = 100; let latest!: CodingActivitySnapshot;
  const tracker = new CodingActivityTracker('computer', s => { latest = s; }, () => now);
  tracker.begin({ id: id(1), repoId: 'app' }, 'Main');
  for (const approval of ['a', 'b']) tracker.receive({ type: 'approval_request', requestId: id(1), id: approval });
  tracker.receive({ type: 'approval_resolved', requestId: id(1), id: 'a' });
  assert.equal(latest.sessions[0]!.phase, 'needs_input');
  tracker.receive({ type: 'approval_resolved', requestId: id(1), id: 'b' });
  assert.equal(latest.sessions[0]!.phase, 'working');
  tracker.begin({ id: id(2), repoId: 'app' }, 'Main');
  tracker.receive({ type: 'error', requestId: id(1) });
  assert.equal(latest.sessions[0]!.id, id(2));
  tracker.receive({ type: 'cancelled', requestId: id(2) });
  now += 121; tracker.publish();
  assert.deepEqual(latest.sessions, []);
});

test('label truncation preserves Unicode that ActivityKit can decode', () => {
  let latest!: CodingActivitySnapshot;
  const tracker = new CodingActivityTracker('computer', s => { latest = s; });
  tracker.begin({ id: id(1), repoId: 'app' }, 'a'.repeat(159) + '🟢');
  assert.equal(latest.sessions[0]!.title, 'a'.repeat(159));
  tracker.begin({ id: id(2), repoId: 'app' }, 'Emoji 🟢');
  assert.equal(latest.sessions[0]!.title, 'Emoji 🟢');
});
