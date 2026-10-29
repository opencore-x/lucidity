import test from 'node:test';
import assert from 'node:assert/strict';
import { RecallQuerySchema } from '@lucidity/shared';
import { ProjectRecall } from './projects.js';

function fixture() {
  const project = { id: 'p1', name: 'Lucidity', description: 'Personal assistant', updatedAt: 'now' };
  const milestone = { id: 'm1', projectId: 'p1', name: 'Memory', description: 'Recall decisions', dueDate: '2026-11-01' };
  const tasks = Array.from({ length: 105 }, (_, n) => ({ id: `t${n}`, projectId: 'p1', milestoneId: 'm1', taskNumber: n,
    title: `Task ${n}`, description: n === 104 ? 'Retain SQLite architecture' : 'Details', status: 'pending', priority: n }));
  const comment = { id: 'c1', content: 'Still pending yesterday.', createdAt: '2026-10-28', userId: 'user' };
  const calls: string[] = [];
  let revoked = false, revokeAtEnd = false;
  const recall = new ProjectRecall(async <T>(path: string): Promise<T> => {
    calls.push(path);
    if (revoked) throw new Error('403');
    if (path === '/api/projects/p1') {
      if (revokeAtEnd && calls.filter(p => p.startsWith('/api/tasks/t')).length) throw new Error('403');
      return project as T;
    }
    if (path.startsWith('/api/milestones?')) return [milestone] as T;
    if (path === '/api/milestones/m1') return milestone as T;
    if (path.startsWith('/api/tasks?')) {
      const offset = Number(new URL(path, 'http://fixture').searchParams.get('offset'));
      return { tasks: tasks.slice(offset, offset + 100), total: tasks.length, hasMore: offset + 100 < tasks.length } as T;
    }
    if (path.endsWith('/comments')) return [comment] as T;
    if (path.startsWith('/api/tasks/t')) return tasks.find(t => '/api/tasks/' + t.id === path) as T;
    throw new Error('Unexpected path ' + path);
  });
  return { recall, tasks, milestone, comment, calls, revoke: () => { revoked = true; }, revokeAtEnd: () => { revokeAtEnd = true; } };
}

test('live fields and dated original comments remain separate; later corrections change revisions', async () => {
  const f = fixture(); f.tasks[0]!.status = 'completed'; f.tasks[0]!.title = 'Architecture';
  const query = RecallQuerySchema.parse({ query: 'Architecture', projectId: 'p1' });
  const first = await f.recall.search(query);
  const task = first.hits.find(h => h.kind === 'task' && h.location.entityId === 't0')!;
  assert.equal(task.authority, 'live'); assert.match(task.excerpt, /completed/);
  const comment = first.hits.find(h => h.kind === 'comment')!;
  assert.equal(comment.authority, 'original'); assert.match(comment.excerpt, /Still pending yesterday/);
  assert.equal(comment.recordedAt, '2026-10-28');
  f.comment.content = 'Correction: completed yesterday';
  assert.equal((await f.recall.read(comment.id, comment.revision)).status, 'changed');
  f.milestone.dueDate = '2026-12-01';
  const oldMilestone = first.hits.find(h => h.kind === 'milestone')!;
  assert.equal((await f.recall.read(oldMilestone.id, oldMilestone.revision)).status, 'changed');
  assert.equal((await f.recall.read(task.id, task.revision)).status, 'available');
});

test('candidate pagination reaches later tasks while only selected evidence is hydrated', async () => {
  const f = fixture();
  const first = await f.recall.search(RecallQuerySchema.parse({ query: 'SQLite', projectId: 'p1', limit: 6 }));
  assert.equal(first.nextOffset, 100); assert.ok(first.hits.length <= 6);
  assert.ok(f.calls.filter(p => p.endsWith('/comments')).length <= 4);
  const next = await f.recall.search(RecallQuerySchema.parse({ query: 'SQLite', projectId: 'p1', offset: first.nextOffset }));
  assert.equal(next.nextOffset, undefined);
  assert.ok(next.hits.some(h => h.kind === 'task' && h.excerpt.includes('Retain SQLite architecture')));
  assert.match(next.coverage.at(-1)!.detail, /101–105 of 105/);
});

test('missing scope, revoked access and unavailable API never masquerade as empty projects', async () => {
  const f = fixture();
  assert.equal((await f.recall.search(RecallQuerySchema.parse({ query: 'Lucidity' }))).coverage[0]!.status, 'unavailable');
  assert.equal(f.calls.length, 0);
  const query = RecallQuerySchema.parse({ query: 'architecture', projectId: 'p1' });
  const first = await f.recall.search(query), source = first.hits[0]!;
  f.revoke();
  assert.equal((await f.recall.read(source.id, source.revision)).status, 'unavailable');
  const result = await f.recall.search(query);
  assert.deepEqual(result.hits, []); assert.equal(result.coverage[0]!.status, 'unavailable');
  const mid = fixture(); mid.revokeAtEnd();
  assert.deepEqual((await mid.recall.search(query)).hits, []);
});
