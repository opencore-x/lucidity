import test from 'node:test';
import assert from 'node:assert/strict';
import { NoticeDiagnostics } from './noticeDiagnostics';

test('diagnostics preserve occurrence, recovery, dismissal and recurrence separately', () => {
  let now = 0; const log = new NoticeDiagnostics(() => now);
  log.occurrence(1, 'computer-update', 'computer'); now = 1000;
  log.occurrence(1, 'computer-update', 'computer'); log.event(1, 'dismissedAt'); now = 3000;
  log.event(1, 'recoveredAt'); log.occurrence(2, 'computer-update', 'computer');
  assert.deepEqual(log.report().incidents[0], { incident: 1, type: 'computer-update', scope: 'computer', occurrences: 2,
    recurrence: 1, firstSeenAt: 0, lastSeenAt: 1000, dismissedAt: 1000, recoveredAt: 3000 });
  assert.equal(log.report().incidents[1].recurrence, 2);
  assert.equal(log.report().incidents[1].dismissedAt, undefined);
});

test('diagnostics are capped, age out and clear without retaining payload-bearing fields', () => {
  let now = 0; const log = new NoticeDiagnostics(() => now);
  for (let n = 0; n < 500; n++) log.occurrence(n, 'action', 'app');
  const report = log.report();
  assert.equal(report.incidents.length, 128); assert.equal(report.droppedIncidents, 372);
  assert.deepEqual(Object.keys(report.incidents[0]).sort(), ['firstSeenAt', 'incident', 'lastSeenAt', 'occurrences', 'recurrence', 'scope', 'type']);
  report.incidents[0].occurrences = 9000;
  assert.equal(log.report().incidents[0].occurrences, 1, 'reports cannot mutate the stored data');
  now += 86_400_001; assert.equal(log.report().incidents.length, 0);
  log.clear(); assert.equal(log.report().droppedIncidents, 0);
});

test('the notice store exports only typed lifecycle data and clears it across accounts', async () => {
  const { WorkbenchNotices } = await import('./workbenchNotices');
  let now = 0; const store = new WorkbenchNotices(() => now);
  store.report('PRIVATE prompt, /secret/file, token=SECRET', 'private-worktree');
  store.report('PRIVATE prompt, /secret/file, token=SECRET', 'private-worktree');
  now = 1000; store.dismiss(store.snapshot()[0].id);
  const report = store.diagnostics.report();
  assert.equal(report.incidents[0].occurrences, 2);
  assert.equal(report.incidents[0].scope, 'worktree');
  assert.equal(report.incidents[0].dismissedAt, 1000);
  assert.doesNotMatch(JSON.stringify(report), /PRIVATE|secret|SECRET|private-worktree/);
  store.condition('activity-read', 'private-worktree', 'read', 'PRIVATE', undefined, true);
  store.condition('activity-read', 'private-worktree', 'read', 'PRIVATE', { label: 'Try again', run() {} });
  store.resolve('activity-read', 'private-worktree');
  assert.equal(store.diagnostics.report().incidents[1].occurrences, 1, 'binding a retry control is not another failure');
  assert.equal(store.diagnostics.report().incidents[1].recoveredAt, 1000);
  store.connection({ auth: 'signed-out', connected: false, presence: null });
  assert.equal(store.diagnostics.report().incidents.length, 0);
});
