import assert from 'node:assert/strict';
import test from 'node:test';
import type { HostEvent, Snapshot, Workspace } from './protocol.js';
import { snapshotPushes, wholeSnapshots } from './snapshotPush.js';

const workspace = (id: string, text: string) => ({ id, messages: [{ id: `${id}:1`, text }] }) as unknown as Workspace;
const snapshot = (revision: number, ...workspaces: Workspace[]) =>
  ({ version: 1, revision, workspaces, approvals: [] }) as unknown as Snapshot;

function window_(main = snapshotPushes()) {
  let deliver!: (event: HostEvent) => void, resends = 0, latest: Snapshot | undefined;
  const stop = wholeSnapshots(listener => { deliver = listener; return () => {}; }, async () => { resends++; })(event => {
    if (event.type === 'snapshot') latest = event.snapshot;
  });
  return { main, stop, send: (value: Snapshot) => deliver(main.next(value)), deliver: (event: HostEvent) => deliver(event),
    get latest() { return latest!; }, get resends() { return resends; } };
}

test('a push carries only the worktrees that changed, so its size does not grow with the others', () => {
  const main = snapshotPushes();
  const idle = Array.from({ length: 100 }, (_, index) => workspace(`idle-${index}`, 'x'.repeat(10_000)));
  main.next(snapshot(1, ...idle, workspace('busy', 'a')));
  const push = main.next(snapshot(2, ...idle, workspace('busy', 'ab')));
  assert.equal(push.type, 'snapshotChanges');
  if (push.type !== 'snapshotChanges') return;
  assert.deepEqual(push.snapshot.workspaces.map(item => item.id), ['busy']);
  assert.ok(JSON.stringify(push).length < 5_000);
});

test('the window rebuilds the whole snapshot and keeps unchanged worktree objects', () => {
  const app = window_();
  app.send(snapshot(1, workspace('a', 'one'), workspace('b', 'two')));
  const [first] = app.latest.workspaces;
  app.send(snapshot(2, workspace('a', 'one'), workspace('b', 'two more')));
  assert.equal(app.latest.revision, 2);
  assert.equal(app.latest.workspaces[0], first);
  assert.deepEqual(app.latest, snapshot(2, workspace('a', 'one'), workspace('b', 'two more')));
  app.send(snapshot(3, workspace('c', 'new'), workspace('a', 'one')));
  assert.deepEqual(app.latest, snapshot(3, workspace('c', 'new'), workspace('a', 'one')));
});

test('a change made in place is still sent', () => {
  const app = window_(), live = workspace('a', 'one');
  app.send(snapshot(1, live));
  live.messages[0]!.text = 'edited';
  app.send(snapshot(2, live));
  assert.equal(app.latest.workspaces[0]!.messages[0]!.text, 'edited');
});

test('a window that missed a push asks once for a whole one and then carries on', async () => {
  const main = snapshotPushes();
  main.next(snapshot(1, workspace('a', 'one')));
  const app = window_(main);
  app.send(snapshot(2, workspace('a', 'two')));
  app.send(snapshot(3, workspace('a', 'three')));
  assert.equal(!!app.latest, false);
  assert.equal(app.resends, 1);
  await new Promise(resolve => setImmediate(resolve));
  main.reset();
  app.send(snapshot(4, workspace('a', 'three')));
  assert.equal(app.latest.revision, 4);
  app.send(snapshot(5, workspace('a', 'four')));
  assert.equal(app.latest.workspaces[0]!.messages[0]!.text, 'four');
  assert.equal(app.resends, 1);
});
