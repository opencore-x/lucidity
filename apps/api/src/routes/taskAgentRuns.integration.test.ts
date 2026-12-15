import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { ALICE, BOB, hasDb, resetDatabase, setTestEnv } from '../test/harness.js';

describe('scheduled task agent runs', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: ReturnType<(typeof import('../app.js'))['createApp']>['app'];
  let projectId: string;
  const computerId = 'alice-mac';
  const call = async (path: string, method = 'GET', body?: unknown, key = ALICE.key) => {
    const response = await app.request(`/api/${path}`, {
      method, headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      ...(body ? { body: JSON.stringify(body) } : {}),
    });
    return { status: response.status, body: await response.json() as any };
  };
  const input = () => ({
    title: 'Measure desktop memory', projectId, description: 'Sample the dev renderer',
    agentRun: { scheduleKey: randomUUID(), schedule: {
      computerId, repoId: 'opencore/lucidity', workerId: uuidv7(),
      runAt: new Date(Date.now() + 3_600_000).toISOString(),
    } },
  });
  const schedule = async () => {
    const result = await call('tasks/scheduled-agent', 'POST', input());
    assert.equal(result.status, 201);
    return result.body.agentRun;
  };
  const act = (id: string, action: string) => call(`task-agent-runs/${id}/delivery`, 'POST', { computerId, action });
  const due = () => call(`task-agent-runs/delivery?computerId=${computerId}`);
  const makeDue = async (id: string) => {
    const { db } = await import('../lib/db.js');
    const { eq, taskAgentRuns } = await import('@lucidity/db');
    await db.update(taskAgentRuns).set({ runAt: new Date(0) }).where(eq(taskAgentRuns.id, id));
  };

  beforeEach(async () => {
    setTestEnv();
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (sql: string) => Promise<unknown> });
    const { computers, projects, projectMembers } = await import('@lucidity/db');
    projectId = uuidv7();
    await db.insert(projects).values({ id: projectId, name: 'Shared project', userId: ALICE.id });
    await db.insert(projectMembers).values({ id: uuidv7(), projectId, userId: BOB.id, access: 'edit' });
    await db.insert(computers).values({ userId: ALICE.id, id: computerId, name: 'Mac mini' });
    app = (await import('../app.js')).createApp().app;
  });

  test('an ordinary reminder stays a task and concurrent retries keep one private run', async () => {
    const ordinary = await call('tasks', 'POST', { title: 'Reminder only', reminderAt: input().agentRun.schedule.runAt });
    assert.equal((await call(`task-agent-runs/task/${ordinary.body.id}`)).body, null);
    const body = input();
    const results = await Promise.all(Array.from({ length: 2 }, () => call('tasks/scheduled-agent', 'POST', body)));
    assert.deepEqual(results.map(result => result.status).sort(), [200, 201]);
    assert.equal(results[0]!.body.id, results[1]!.body.id);
    const { id, agentRun } = results[0]!.body;
    assert.equal(agentRun.workerId, body.agentRun.schedule.workerId);
    assert.equal(agentRun.status, 'scheduled');
    assert.equal((await call(`tasks/${id}`, 'GET', undefined, BOB.key)).body.agentRun, undefined);
    assert.equal((await call(`task-agent-runs/task/${id}`, 'GET', undefined, BOB.key)).body, null);
    assert.equal((await call('task-agent-runs/delivery?computerId=wrong')).status, 403);
    assert.deepEqual((await due()).body, []);
    assert.equal((await act(agentRun.id, 'queue')).status, 409);
  });

  test('a due run transitions through the queue once and keeps its original assignment', async () => {
    const run = await schedule();
    await makeDue(run.id);
    await call(`tasks/${run.taskId}`, 'PATCH', { description: 'Changed in the shared project' }, BOB.key);
    assert.equal((await due()).body[0].description, 'Sample the dev renderer');
    assert.equal((await act(run.id, 'queue')).body.status, 'queued');
    assert.equal((await act(run.id, 'queue')).body.status, 'queued');
    const starts = await Promise.all([act(run.id, 'start'), act(run.id, 'start')]);
    assert.deepEqual(starts.map(result => result.status).sort(), [200, 409]);
    assert.equal((await act(run.id, 'complete')).body.status, 'completed');
    assert.deepEqual((await due()).body, []);
    assert.equal((await call(`tasks/${run.taskId}`)).body.status, 'pending', 'finishing Code does not verify task completion');
  });

  test('cancelling before execution and completing a task both stop a queued run', async () => {
    const cancelled = await schedule();
    await makeDue(cancelled.id);
    await act(cancelled.id, 'queue');
    const cancellation = await call(`task-agent-runs/task/${cancelled.taskId}/cancel`, 'POST');
    assert.equal(cancellation.body.status, 'cancelled');
    assert.equal((await act(cancelled.id, 'start')).status, 409);

    const completed = await schedule();
    await makeDue(completed.id);
    await act(completed.id, 'queue');
    assert.equal((await call(`tasks/${completed.taskId}`, 'PATCH', { status: 'completed' })).status, 200);
    assert.equal((await act(completed.id, 'start')).body.status, 'cancelled');
    assert.deepEqual((await due()).body, []);
  });
});
