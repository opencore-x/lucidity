import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import type { DecisionClient, DecisionResult } from '@lucidity/decisions';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('daily plan interpretation', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, seen: string[];
  const client: DecisionClient = { async evaluate(request) {
    seen.push(JSON.stringify(request.state));
    return { ok: true, model: 'fixture', elapsedMs: 1, answers: Object.fromEntries(Object.keys(request.questions).map((key) => [key,
      { type: 'choice', choice: key === 'focus' ? 'none' : 'new', confidence: 1, probabilities: { new: 1 } },
    ])) } as unknown as DecisionResult<typeof request.questions>;
  } };
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> }, { betaAccess: false });
    const app = createApp({ planningClient: client }).app;
    alice = as(app, ALICE); bob = as(app, BOB); seen = [];
  });
  async function grant() {
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`INSERT INTO feature_grants(id, user_id, feature, source, monthly_limit, reason)
      VALUES (${uuidv7()}, ${ALICE.id}, 'smart_capture', 'complimentary', 100, 'test')`);
  }
  test('manual search works without AI access and hides other users’ Inbox', async () => {
    await bob('POST', '/api/tasks', { title: 'Secret birthday' });
    const own = (await alice('POST', '/api/tasks', { title: 'Birthday call' })).body;
    const result = await alice('GET', '/api/day-plans/tasks?q=birthday');
    assert.equal(result.status, 200); assert.deepEqual(result.body.map((task: any) => task.id), [own.id]);
    const response = await alice('POST', '/api/day-plans/interpret', { text: 'Call Nitin' });
    assert.equal(response.status, 403); assert.equal(seen.length, 0);
  });
  test('provider context is scoped and interpretation creates no tasks or plan', async () => {
    await grant(); await bob('POST', '/api/tasks', { title: 'Call secret person' });
    const response = await alice('POST', '/api/day-plans/interpret', { text: 'Call Nitin' });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.equal(response.body.suggestions[0].title, 'Call Nitin');
    assert.ok(!seen.join('').includes('secret person'));
    assert.equal((await alice('GET', '/api/tasks?project_id=none')).body.tasks.length, 0);
    assert.equal((await alice('GET', '/api/day-plans/2026-09-27')).body.plan, null);
  });
  test('project task numbers find tasks whose titles were not spoken', async () => {
    const project = (await alice('POST', '/api/projects', { name: 'Lucidity', key: 'LUC' })).body;
    const task = (await alice('POST', '/api/tasks', { title: 'Time blocking', projectId: project.id })).body;
    const result = await alice('GET', `/api/day-plans/tasks?q=${encodeURIComponent(`Lucidity #${task.taskNumber}`)}`);
    assert.equal(result.body[0].id, task.id);
    assert.equal(result.body[0].projectName, 'Lucidity');
  });
  test('concurrent requests cannot exceed the shared daily reservation cap', async () => {
    await grant();
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    // The injected provider uses a test cap of 100 without configuring real keys.
    await db.execute(sql`INSERT INTO capture_attempts(id) SELECT gen_random_uuid() FROM generate_series(1, 99)`);
    const results = await Promise.all([1, 2, 3].map(() => alice('POST', '/api/day-plans/interpret', { text: 'Call Nitin' })));
    assert.equal(results.filter((result) => result.status === 200).length, 1, JSON.stringify(results));
    assert.equal(results.filter((result) => result.status === 429).length, 2);
    assert.equal(seen.length, 1);
  });
});
