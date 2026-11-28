import test from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { useWorkbenchError } from '../renderer/useWorkbenchError';
import { WorkbenchNotices, NOTICE_GRACE_MS, NOTICE_RECOVERY_MS, BACKGROUND_REPEATS, BACKGROUND_WINDOW_MS } from './workbenchNotices';
import type { ConnectionView, Snapshot } from './protocol';

const online = (computer = 'mac'): ConnectionView => ({ auth: 'signed-in', account: { id: 'account', name: '', email: '' }, connected: true,
  presence: { type: 'presence', daemonConnected: true, readOnly: false, computer: { id: computer, name: 'Mac', pairedAt: '', lastSeenAt: '' } } });
const snapshot = (...ids: string[]) => ({ workspaces: ids.map(id => ({ id })) }) as Snapshot;
const update = 'Computer update in progress; new work is paused';
function fixture() {
  let now = 0;
  const store = new WorkbenchNotices(() => now);
  store.connection(online());
  return { store, advance(ms: number) { now += ms; store.tick(); } };
}

test('computer failures coalesce across worktrees without reordering or repeating the grace period', () => {
  const { store, advance } = fixture(); store.updateSnapshot(snapshot('one', 'two'));
  store.report(update, 'one', { background: true });
  assert.equal(store.snapshot().length, 0);
  advance(NOTICE_GRACE_MS); const id = store.snapshot()[0].id;
  store.report('File save failed');
  store.report('Translated update message', 'two', { background: true, code: 'daemon_updating' });
  assert.deepEqual(store.snapshot().map(item => item.id), [id, id + 1]);
  assert.equal(store.snapshot()[0].workspaceId, undefined);
  store.updateSnapshot(snapshot('two'));
  assert.equal(store.snapshot()[0].id, id, 'removing one worktree does not remove the computer condition');
});

test('dismissal stays effective during an incident, but a recovered incident can recur', () => {
  const { store, advance } = fixture();
  store.report(update, undefined, { background: true }); advance(NOTICE_GRACE_MS);
  store.dismiss(store.snapshot()[0].id);
  store.report(update, 'other', { background: true }); advance(30_000);
  assert.equal(store.snapshot().length, 0); assert.equal(store.needsProbe(), true);
  store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS);
  assert.equal(store.needsProbe(), false);
  store.report(update, undefined, { background: true }); advance(NOTICE_GRACE_MS);
  assert.equal(store.snapshot().length, 1);
});

test('reconnect and elapsed time are not recovery; fresh evidence survives a settling window', () => {
  const { store, advance } = fixture();
  store.report(update, undefined, { background: true }); advance(60_000);
  store.connection({ ...online(), connected: false }); store.connection(online());
  assert.equal(store.snapshot()[0].kind, 'computer-update');
  const stale = store.probeToken();
  store.report(update, undefined, { background: true }); store.recovered(stale); advance(10_000);
  assert.equal(store.snapshot()[0].kind, 'computer-update', 'a read started before the latest failure proves nothing');
  store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS - 1);
  assert.equal(store.snapshot()[0].kind, 'computer-update');
  store.probeFailed(store.probeToken()); advance(1);
  assert.equal(store.snapshot()[0].kind, 'computer-update', 'failed recheck cancels pending recovery');
  store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS);
  assert.equal(store.snapshot().length, 0);
});

test('brief disconnects stay quiet and flapping does not reset dismissal', () => {
  const { store, advance } = fixture();
  store.connection({ ...online(), connected: false }); advance(500);
  store.connection(online()); store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS);
  assert.equal(store.snapshot().length, 0);
  store.connection({ ...online(), connected: false }); advance(NOTICE_GRACE_MS);
  store.dismiss(store.snapshot()[0].id);
  store.connection(online()); store.recovered(store.probeToken()); advance(1000);
  store.connection({ ...online(), connected: false }); advance(60_000);
  assert.equal(store.snapshot().length, 0); store.connection(online());
  assert.equal(store.needsProbe(), true);
});

for (const first of ['computer-update', 'computer-offline'] as const) {
  test(`a newer computer failure cancels pending ${first} recovery`, () => {
    const { store, advance } = fixture();
    const report = (kind: typeof first) => store.report(kind, undefined, {
      background: true, code: kind === 'computer-update' ? 'daemon_updating' : 'computer_offline',
    });
    report(first); advance(3000);
    const stale = store.probeToken(); store.recovered(stale);
    advance(1000); report(first === 'computer-update' ? 'computer-offline' : 'computer-update');
    store.recovered(stale); advance(4000);
    assert.equal(store.snapshot().length, 2, 'online presence and an older success cannot resolve either failure');
    assert.ok(store.diagnostics.report().incidents.every(item => item.recoveredAt === undefined));
    store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS - 1);
    assert.equal(store.snapshot().length, 2, 'fresh evidence starts a full settling window');
    advance(1); assert.equal(store.snapshot().length, 0);
    assert.ok(store.diagnostics.report().incidents.every(item => item.recoveredAt === 13_000));
  });
}

test('a cross-kind failure restores a notice hidden during early recovery without undoing dismissal', () => {
  const { store, advance } = fixture();
  store.report(update, undefined, { background: true }); advance(500);
  store.recovered(store.probeToken()); advance(500);
  store.report('offline', undefined, { background: true, code: 'computer_offline' });
  advance(NOTICE_GRACE_MS);
  assert.deepEqual(store.snapshot().map(item => item.kind), ['computer-update', 'computer-offline']);
  store.dismiss(store.snapshot()[0].id);
  store.recovered(store.probeToken()); advance(1000);
  store.report('offline', undefined, { background: true, code: 'computer_offline' });
  advance(NOTICE_RECOVERY_MS);
  assert.deepEqual(store.snapshot().map(item => item.kind), ['computer-offline']);
  assert.ok(store.diagnostics.report().incidents.every(item => item.recoveredAt === undefined));
});

test('failed actions survive recovery and unknown errors never expire', () => {
  const { store, advance } = fixture();
  store.report(update); store.report('Could not preserve drafts. Save your files.');
  store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS);
  assert.match(store.snapshot()[0].message, /blocked.*try it again/);
  assert.equal(store.snapshot()[0].condition, false);
  assert.match(store.snapshot()[1].message, /preserve drafts/);
  advance(86_400_000); assert.equal(store.snapshot().length, 2);
  store.dismiss(store.snapshot()[0].id); store.report(update);
  assert.equal(store.snapshot()[1].kind, 'computer-update', 'a new user action is a new incident');
});

test('ownership recovery preserves failed action truth while removing obsolete instructions', () => {
  const { store } = fixture(); store.connection({ ...online(), presence: { ...online().presence!, readOnly: true } });
  store.report('Choose “Use on this device” before making changes.');
  assert.doesNotMatch(store.snapshot()[0].message, /Use on this device/);
  store.connection(online()); assert.match(store.snapshot()[0].message, /blocked.*try it again/);
  assert.doesNotMatch(store.snapshot()[0].message, /Use on this device/);
});

test('old control errors never ask for a manual switch while reconnecting', () => {
  const { store } = fixture();
  store.connection({ ...online(), connected: false });
  store.report(new Error("Error invoking remote method 'code:request': Error: Choose “Use on this device” before changing computer settings."));
  const notice = store.snapshot().find(item => item.kind === 'control');
  assert.ok(notice);
  assert.match(notice.message, /action was not sent/);
  assert.doesNotMatch(notice.message, /Use on this device|Use here/);
  assert.equal(notice.failedAction, true);
});

test('identity changes clear notices and reject old recovery evidence; workspace removal is scoped', () => {
  const { store, advance } = fixture(); store.updateSnapshot(snapshot('one', 'two'));
  store.report('Read failed', 'one', { background: true }); store.report('Save failed');
  store.updateSnapshot(snapshot('two')); assert.equal(store.snapshot().length, 1);
  store.report('Late failure', 'one'); assert.equal(store.snapshot().length, 1);
  const stale = store.probeToken(); store.connection(online('new-mac'));
  assert.equal(store.snapshot().length, 0);
  store.report(update, undefined, { background: true }); store.recovered(stale); advance(30_000);
  assert.equal(store.snapshot()[0].kind, 'computer-update');
  store.connection({ auth: 'signed-out', connected: false, presence: null });
  assert.equal(store.snapshot().length, 0);
});

test('Activity dismissal is stable through retries and timestamps, and only its successful read resolves it', () => {
  const { store, advance } = fixture();
  store.condition('activity-read', 'one', 'read', 'Retrying'); advance(NOTICE_GRACE_MS);
  store.dismiss(store.snapshot()[0].id);
  store.condition('activity-read', 'one', 'read', 'Retrying');
  store.condition('activity-update', 'two', 'repair:action', 'Sign in');
  store.connection(online()); advance(60_000);
  assert.equal(store.snapshot().length, 1);
  store.resolve('activity-read', 'one');
  store.condition('activity-read', 'one', 'read', 'Retrying'); advance(NOTICE_GRACE_MS);
  assert.equal(store.snapshot().length, 2);
  store.resolve('activity-read', 'one'); assert.equal(store.snapshot()[0].workspaceId, 'two');
});

test('hook publishes stable store events and individual dismissals', async () => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  let state!: ReturnType<typeof useWorkbenchError>, renderer!: ReactTestRenderer;
  function View() { state = useWorkbenchError(); return null; }
  try {
    await act(async () => { renderer = create(createElement(View)); });
    await act(async () => { state[1]('Save failed'); state[1]('Open failed'); state[1]('Save failed'); });
    assert.deepEqual(state[0].map(item => item.message), ['Save failed', 'Open failed']);
    await act(async () => state[4](state[0][0].id));
    assert.deepEqual(state[0].map(item => item.message), ['Open failed']);
  } finally { await act(async () => renderer?.unmount()); }
});

test('a user action rejected during a dismissed background incident is still shown', () => {
  const { store, advance } = fixture();
  store.report(update, undefined, { background: true }); advance(NOTICE_GRACE_MS);
  store.dismiss(store.snapshot()[0].id); store.report(update);
  assert.equal(store.snapshot().length, 1);
  assert.match(store.snapshot()[0].message, /action was not sent/);
});

test('offline background errors coalesce, but uncertain interrupted actions stay truthful', () => {
  const { store, advance } = fixture();
  store.report('Connection interrupted.', 'one', { background: true });
  store.report('Your paired computer is offline. Your work has not been sent.', 'two', { background: true });
  store.report('Connection interrupted.'); advance(NOTICE_GRACE_MS);
  assert.deepEqual(store.snapshot().map(item => item.kind), ['computer-offline', 'action']);
  store.recovered(store.probeToken()); advance(NOTICE_RECOVERY_MS);
  assert.equal(store.snapshot()[0].message, 'Connection interrupted.');
});

test('Activity remount disables stale callbacks without losing its incident or dismissal', () => {
  const { store, advance } = fixture(); let retried = 0;
  store.condition('activity-read', 'one', 'read', 'Retrying', { label: 'Try again', run: () => { retried++; } });
  advance(NOTICE_GRACE_MS); const id = store.snapshot()[0].id;
  store.pauseActivity('one'); assert.equal(store.snapshot()[0].action?.disabled, true);
  store.condition('activity-read', 'one', 'read', 'Retrying', { label: 'Try again', run: () => { retried += 10; } });
  assert.equal(store.snapshot()[0].id, id); store.snapshot()[0].action!.run(); assert.equal(retried, 10);
  store.dismiss(id); store.pauseActivity('one');
  store.condition('activity-read', 'one', 'read', 'Retrying'); assert.equal(store.snapshot().length, 0);
});

test('a one-off background failure stays quiet and recovers; one that keeps repeating is shown', () => {
  const { store, advance } = fixture(); store.updateSnapshot(snapshot('one'));
  store.report('Shell list failed', 'one', { background: true });
  assert.deepEqual(store.snapshot(), [], 'a single background failure is not a notice');
  assert.equal(store.diagnostics.report().incidents.length, 1, 'but it is recorded for the report');
  advance(BACKGROUND_WINDOW_MS + 1);
  assert.notEqual(store.diagnostics.report().incidents[0].recoveredAt, undefined, 'it recovers once it stops repeating');
  for (let i = 1; i < BACKGROUND_REPEATS; i++) { store.report('Shell list failed', 'one', { background: true }); advance(10_000); }
  assert.deepEqual(store.snapshot(), []);
  store.report('Shell list failed', 'one', { background: true });
  assert.equal(store.snapshot()[0]?.message, 'Shell list failed');
  store.report('Save failed', 'one');
  assert.equal(store.snapshot().at(-1)?.message, 'Save failed', 'a failed action is shown straight away');
  store.report('History unavailable', 'one', { background: true, settled: true });
  assert.equal(store.snapshot().at(-1)?.message, 'History unavailable', 'a failure that exhausted its retries is shown at once');
});
