import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('thinking-model day planning', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
  beforeEach(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app;
    alice = as(app, ALICE); bob = as(app, BOB);
  });
  const action = (title: string, projectId: string | null = null, taskNumber: number | null = null) =>
    ({ title, words: title, projectId, taskNumber, focus: false });
  test('new personal actions need no Jev grant and review has no writes', async () => {
    const text = 'Clean my room. Get a haircut.';
    const extraction = { actions: [action('Clean my room'), action('Get a haircut')], questions: [] };
    const matching = { matches: extraction.actions.map((_, actionIndex) => ({ actionIndex, taskId: null, question: null })) };
    const response = await alice('POST', '/api/day-plans/review', { text, extraction, matching });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    assert.deepEqual(response.body.suggestions.map((item: any) => item.title), ['Clean my room', 'Get a haircut']);
    assert.equal((await alice('GET', '/api/tasks?project_id=none')).body.tasks.length, 0);
    assert.equal((await alice('GET', '/api/day-plans/2026-09-28')).body.plan, null);
    assert.equal((await alice('POST', '/api/day-plans/interpret', { text })).status, 410);
  });
  test('per-action retrieval finds later projects and preserves exact project task numbers', async () => {
    const first = (await alice('POST', '/api/projects', { name: 'Coffee machine', key: 'COF' })).body;
    const later = (await alice('POST', '/api/projects', { name: 'Jaquar', key: 'JAQ' })).body;
    await alice('POST', '/api/tasks', { title: 'Coffee architecture', projectId: first.id });
    const target = (await alice('POST', '/api/tasks', { title: 'Test modules', projectId: later.id })).body;
    const text = `Coffee machine architecture has many details and ideas I am considering before making a start on several milestones. Jaquar task ${target.taskNumber}.`;
    const extraction = { actions: [action(`Jaquar task ${target.taskNumber}`, later.id, target.taskNumber)], questions: [] };
    const candidate = await alice('POST', '/api/day-plans/candidates', { text, extraction });
    assert.equal(candidate.status, 200);
    assert.deepEqual(candidate.body.candidates[0].tasks.map((task: any) => task.id), [target.id]);
    const response = await alice('POST', '/api/day-plans/review', { text, extraction, matching: { matches: [{ actionIndex: 0, taskId: target.id, question: null }] } });
    assert.equal(response.status, 200);
    assert.equal(response.body.suggestions[0].task.id, target.id);
    assert.equal(response.body.suggestions[0].title, 'Test modules');
  });
  test('an older exact title is ranked before a busy project’s recent tasks', async () => {
    const project = (await alice('POST', '/api/projects', { name: 'Jaquar', key: 'JAQ' })).body;
    const target = (await alice('POST', '/api/tasks', { title: 'Verify tenant isolation', projectId: project.id })).body;
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    await db.execute(sql`INSERT INTO tasks (id, user_id, project_id, title, updated_at)
      SELECT gen_random_uuid(), ${ALICE.id}::uuid, ${project.id}::uuid, 'Unrelated maintenance ' || n, now() + interval '1 minute'
      FROM generate_series(1, 205) n`);
    const text = 'Verify tenant isolation in Jaquar';
    const result = await alice('POST', '/api/day-plans/candidates', { text, extraction: { actions: [action(text, project.id)], questions: [] } });
    assert.equal(result.status, 200);
    assert.equal(result.body.candidates[0].tasks[0].id, target.id);
  });
  test('private projects/tasks never reach context, candidates or a forged review', async () => {
    const privateProject = (await bob('POST', '/api/projects', { name: 'Secret', key: 'SEC' })).body;
    const privateTask = (await bob('POST', '/api/tasks', { title: 'Clean my room', projectId: privateProject.id })).body;
    const context = await alice('GET', '/api/day-plans/context');
    assert.equal(context.status, 200);
    assert.ok(!JSON.stringify(context.body).includes(privateProject.id));
    const text = 'Clean my room';
    const extraction = { actions: [action(text)], questions: [] };
    const candidate = await alice('POST', '/api/day-plans/candidates', { text, extraction });
    assert.equal(candidate.body.candidates[0].tasks.length, 0);
    const forged = await alice('POST', '/api/day-plans/review', { text, extraction, matching: { matches: [{ actionIndex: 0, taskId: privateTask.id, question: null }] } });
    assert.equal(forged.status, 409);
    const foreignProject = await alice('POST', '/api/day-plans/candidates', { text, extraction: { actions: [action(text, privateProject.id)], questions: [] } });
    assert.equal(foreignProject.status, 409);
  });
  test('deleted matches fail revalidation; unmatched numbers ask a question', async () => {
    const task = (await alice('POST', '/api/tasks', { title: 'Clean my room' })).body;
    const text = 'Clean my room';
    const extraction = { actions: [action(text)], questions: [] };
    await alice('DELETE', `/api/tasks/${task.id}`);
    const stale = await alice('POST', '/api/day-plans/review', { text, extraction, matching: { matches: [{ actionIndex: 0, taskId: task.id, question: null }] } });
    assert.equal(stale.status, 409);
    const missing = await alice('POST', '/api/day-plans/review', { text: 'Work on task 37',
      extraction: { actions: [action('Work on task 37', null, 37)], questions: [] },
      matching: { matches: [{ actionIndex: 0, taskId: null, question: null }] } });
    assert.equal(missing.body.suggestions.length, 0);
    assert.match(missing.body.unresolved[0], /#37/);
  });
});
