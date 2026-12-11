import test from 'node:test';
import assert from 'node:assert/strict';
import { sameSnapshotContent } from '../renderer/snapshotContent';
import type { Snapshot } from './protocol';

const snapshot = (revision: number, text = 'Ship it', extra: Record<string, unknown> = {}) => ({
  version: 1, revision, workReady: true, activeId: 'a', approvals: [],
  workspaces: [{ id: 'a', title: 'Fix the leak', messages: [{ id: 'm1', role: 'user', text }], queue: [], ...extra }],
}) as unknown as Snapshot;

test('a push that only moves the revision is the same content', () => {
  assert.equal(sameSnapshotContent(snapshot(1), snapshot(7)), true);
});

test('any change below the top level is new content', () => {
  assert.equal(sameSnapshotContent(snapshot(1), snapshot(2, 'Ship it now')), false);
  assert.equal(sameSnapshotContent(snapshot(1), snapshot(2, 'Ship it', { hasActiveTurn: true })), false);
  assert.equal(sameSnapshotContent(snapshot(1, 'Ship it', { hasActiveTurn: undefined }), snapshot(2)), false);
  const longer = snapshot(2);
  (longer.workspaces[0].messages as unknown[]).push({ id: 'm2', role: 'assistant', text: 'Done' });
  assert.equal(sameSnapshotContent(snapshot(1), longer), false);
});

test('an array is never the same content as an object with the same entries', () => {
  const left = snapshot(1, 'Ship it', { queue: [] });
  const right = snapshot(2, 'Ship it', { queue: {} });
  assert.equal(sameSnapshotContent(left, right), false);
});
