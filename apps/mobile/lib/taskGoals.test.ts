import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GoalSchema, GoalLinkInputSchema, type GoalDetail } from '@lucidity/shared';
import { taskGoalLinkWrite, taskGoalOptions } from './taskGoals';

const taskId = '01900000-0000-7000-8000-000000000071';
function goal(id: string, status: GoalDetail['goal']['status'] = 'active'): GoalDetail {
  return {
    goal: GoalSchema.parse({
      id,
      title: id,
      status,
      revision: 7,
      timeframe: { start: '2026-10-01', end: '2026-10-31', precision: 'month', timeZone: 'UTC' },
      createdAt: '2026-10-01T00:00:00Z',
      updatedAt: '2026-10-01T00:00:00Z',
    }),
    links: [],
    checks: [],
    actions: [],
  };
}
const base = goal('01900000-0000-7000-8000-000000000072');
const link = {
  ...GoalLinkInputSchema.parse({ kind: 'task', id: taskId, reason: 'Related task' }),
  title: 'Task',
  available: true,
  updatedAt: '2026-10-01T00:00:00Z',
};

test('task goals support multiple links without inferring a task link from its project', () => {
  const other = goal('01900000-0000-7000-8000-000000000073', 'paused');
  const options = taskGoalOptions(
    [
      { ...base, links: [link] },
      { ...other, links: [link] },
      { ...goal('01900000-0000-7000-8000-000000000074'), links: [{ ...link, kind: 'project' }] },
    ],
    taskId,
  );
  assert.deepEqual(
    options.filter((item) => item.selected).map((item) => item.value),
    [base.goal.id, other.goal.id],
  );
});

test('archived goals stay visible only while linked so they can be removed', () => {
  const archived = { ...base, goal: { ...base.goal, status: 'archived' as const } };
  assert.deepEqual(taskGoalOptions([archived], taskId), []);
  const [option] = taskGoalOptions([{ ...archived, links: [link] }], taskId);
  assert.equal(option.selected, true);
  assert.match(option.label, /archived/);
  assert.deepEqual(
    taskGoalOptions([{ ...archived, links: [{ ...link, state: 'rejected' }] }], taskId),
    [],
  );
});

test('removal records a rejection; explicit relinking uses the current revision', () => {
  const removal = taskGoalLinkWrite({ ...base, links: [link] }, taskId);
  assert.equal(removal.body.state, 'rejected');
  assert.equal(removal.body.revision, 7);
  assert.equal(removal.path, `/${base.goal.id}/links`);
  assert.equal(removal.method, 'PUT');
  const addition = taskGoalLinkWrite({ ...base, links: [{ ...link, state: 'rejected' }] }, taskId);
  assert.equal(addition.body.state, 'active');
  assert.equal(addition.body.source, 'manual');
  assert.equal(addition.body.id, taskId);
  GoalLinkInputSchema.parse(addition.body);
  assert.equal(link.state, 'active');
});
