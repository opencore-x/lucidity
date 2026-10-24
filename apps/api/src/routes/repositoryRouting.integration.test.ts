import assert from 'node:assert/strict';
import { before, beforeEach, describe, test } from 'node:test';
import { uuidv7 } from 'uuidv7';
import { computers, tasks, repositoryAssociations, repositoryRoutingReviews, lucidInvocations, repositoryRoutingEvents, fastAiUsage, eq } from '@lucidity/db';
import { ROUTING_CONSENT_VERSION } from '@lucidity/shared';
import type { DecisionClient } from '@lucidity/decisions';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('repository routing', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let db: (typeof import('../lib/db.js'))['db'];
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>;
  let taskId: string, id: string, token: string, computerId: string, calls: number, intent: string, choice: string, outage: boolean;
  let gate: Promise<void> | undefined;
  const candidates = [{ id: 'app', name: 'App', metadataRevision: 'app:1' }, { id: 'app-docs', name: 'App docs', metadataRevision: 'docs:1' }];
  const client: DecisionClient = { evaluate: async () => {
    calls++;
    await gate;
    return outage ? { ok: false, reason: 'unavailable', elapsedMs: 10 } : { ok: true, model: 'fixture', elapsedMs: 10, costUsd: 0.001,
      answers: { intent: { type: 'choice', choice: intent, probabilities: { code: 1, general: 0, insufficient: 0 } },
        repository: { type: 'choice', choice, probabilities: { r0: 0.7, r1: 0.3, none: 0 } } } } as never;
  } };
  before(async () => {
    setTestEnv(); db = (await import('../lib/db.js')).db;
    const app = (await import('../app.js')).createApp({ repositoryClient: client }).app;
    alice = as(app, ALICE); bob = as(app, BOB);
  });
  beforeEach(async () => {
    await resetDatabase(db); calls = 0; intent = 'code'; choice = 'r0'; outage = false; gate = undefined;
    computerId = uuidv7(); token = uuidv7();
    await db.insert(computers).values({ userId: ALICE.id, id: computerId, name: 'Test computer' });
    const task = await alice('POST', '/api/tasks', { title: 'Fix chat keyboard' });
    taskId = task.body.id;
    const comment = await alice('POST', `/api/tasks/${task.body.id}/comments`, { id: uuidv7(), content: '@lucid fix the chat keyboard', invokeLucid: true });
    id = comment.body.lucidInvocation.id;
    assert.equal((await alice('POST', `/api/lucid/invocations/${id}`, { action: 'claim', claimToken: token })).status, 200);
  });
  const decide = (revision = 0, extra = {}) => alice('POST', `/api/repository-routing/${id}/decide`, { claimToken: token, computerId, candidates, revision, ...extra });
  const consent = () => alice('POST', '/api/repository-routing/consent', { granted: true, version: ROUTING_CONSENT_VERSION });
  const change = (revision: number, extra = {}) => alice('POST', `/api/repository-routing/${id}/change`, { revision, commandId: uuidv7(), reason: 'Choose the correct repository.', ...extra });
  const progress = (routing: any, state: string) => alice('POST', `/api/repository-routing/${id}/progress`, {
    claimToken: token, computerId, revision: routing.revision, decisionId: routing.runs.at(-1).decisionId, state,
  });

  test('old Fast AI consent never authorizes sending shared text; explicit consent admits one metered decision', async () => {
    assert.equal((await decide()).body.routing.state, 'needs_consent');
    assert.equal(calls, 0);
    assert.equal((await alice('POST', '/api/repository-routing/consent', { granted: true, version: 'old' })).status, 400);
    await consent(); await change(0);
    const selected = await decide(1);
    assert.equal(selected.status, 200); assert.equal(selected.body.routing.runs[0].repositoryId, 'app');
    assert.deepEqual((await decide(1)).body.routing, selected.body.routing);
    assert.equal(calls, 1);
    assert.equal((await db.select().from(fastAiUsage)).length, 1);
    const events = await db.select().from(repositoryRoutingEvents);
    assert.equal(events.length, 2);
    assert.ok(!JSON.stringify(events).includes('fix the chat keyboard'));
  });
  test('routing requires the invoker, current computer and exclusive invocation claim', async () => {
    assert.equal((await bob('GET', `/api/repository-routing/${id}`)).status, 404);
    assert.equal((await decide(0, { computerId: uuidv7() })).status, 409);
    assert.equal((await decide(0, { claimToken: uuidv7() })).status, 409);
    assert.equal(calls, 0); assert.equal((await db.select().from(repositoryRoutingEvents)).length, 0);
  });
  test('a selected repository needs no hosted consent and duplicate corrections do not create runs', async () => {
    await decide();
    const command = { commandId: uuidv7(), repositoryId: 'app-docs' };
    const selected = await change(0, command);
    assert.deepEqual((await change(0, command)).body, selected.body);
    assert.equal((await change(0, { ...command, repositoryId: 'app' })).status, 409);
    const routed = await decide(1);
    assert.equal(routed.body.routing.runs.length, 1);
    assert.equal(routed.body.routing.runs[0].repositoryId, 'app-docs');
    assert.equal(calls, 0);
    const events = await db.select().from(repositoryRoutingEvents);
    assert.equal((events.at(-1)!.event as any).verification, 'user_confirmed');
  });
  test('corrections preserve linked history, reject old progress and keep agent assertions tentative', async () => {
    await consent(); const first = (await decide()).body.routing;
    assert.equal((await progress(first, 'verifying')).status, 200);
    assert.equal((await change(0, { repositoryId: 'app-docs', claimToken: token, computerId, evidence: ['README identifies the documentation repository.'] })).status, 200);
    assert.equal((await progress(first, 'working')).status, 409);
    const second = (await decide(1)).body.routing;
    assert.equal(second.runs.length, 2); assert.equal(second.runs[0].state, 'corrected');
    assert.notEqual(second.runs[0].workerId, second.runs[1].workerId);
    const events = await db.select().from(repositoryRoutingEvents);
    const correction = events.map((e) => e.event as any).find((e) => e.kind === 'correction');
    assert.equal(correction.decisionId, first.runs[0].decisionId);
    assert.equal(correction.verification, 'tentative');
    assert.equal((events.at(-1)!.event as any).verification, 'tentative');
  });
  test('work cannot skip verification, and completion records one outcome', async () => {
    await consent(); const routed = (await decide()).body.routing;
    assert.equal((await progress(routed, 'working')).status, 409);
    assert.equal((await progress(routed, 'verifying')).status, 200);
    assert.equal((await progress(routed, 'working')).status, 200);
    assert.equal((await progress(routed, 'completed')).status, 200);
    const saved = await alice('GET', `/api/repository-routing/${id}`);
    assert.equal(saved.body.invocation.status, 'completed');
    assert.equal((await progress(routed, 'completed')).status, 409);
    assert.equal((await db.select().from(repositoryRoutingEvents).where(eq(repositoryRoutingEvents.invocationId, id))).length, 4);
  });
  test('general questions, no match and outages do not allocate Code runs', async () => {
    await consent(); intent = 'general';
    assert.equal((await decide()).body.routing.state, 'general');
    await change(0); intent = 'code'; choice = 'none';
    assert.equal((await decide(1)).body.routing.state, 'needs_repository');
    await change(1); outage = true;
    const unavailable = await decide(2);
    assert.equal(unavailable.body.routing.state, 'needs_repository');
    assert.equal(unavailable.body.routing.runs.length, 0);
  });
  test('Stop is durable and Code output cannot be published into the shared thread', async () => {
    await consent(); const routed = (await decide()).body.routing;
    assert.equal((await alice('POST', `/api/lucid/invocations/${id}`, { action: 'complete', claimToken: token, content: 'Private repository output' })).status, 409);
    await alice('POST', `/api/lucid/invocations/${id}`, { action: 'stop' });
    assert.equal((await progress(routed, 'verifying')).status, 409);
    const state = (await alice('GET', `/api/repository-routing/${id}`)).body;
    assert.equal(state.invocation.status, 'stopped');
    assert.equal(state.invocation.routingState, 'code');
    assert.equal(state.routing.runs[0].state, 'stopped');
  });
  test('concurrent delivery shares one decision and withdrawing consent prevents a start', async () => {
    await consent();
    let release!: () => void;
    gate = new Promise<void>((resolve) => { release = resolve; });
    const first = decide();
    try {
      const deadline = Date.now() + 5000;
      while (!calls && Date.now() < deadline) await new Promise((resolve) => setTimeout(resolve, 5));
      assert.equal(calls, 1);
      assert.equal((await decide()).body.routing.state, 'choosing');
      await alice('POST', '/api/repository-routing/consent', { granted: false, version: ROUTING_CONSENT_VERSION });
    } finally { release(); }
    const response = await first;
    assert.equal(response.body.routing.state, 'needs_consent');
    assert.equal(response.body.routing.runs.length, 0);
    assert.equal(calls, 1);
  });
  test('an interrupted hosted decision is recorded without running inference again', async () => {
    const decisionId = uuidv7();
    await db.update(lucidInvocations).set({ routing: { computerId, revision: 0, candidates, runs: [], state: 'choosing',
      pendingDecisionId: decisionId, decisionStartedAt: new Date(Date.now() - 60_000).toISOString() } }).where(eq(lucidInvocations.id, id));
    assert.equal((await decide()).body.routing.state, 'needs_repository');
    assert.equal(calls, 0);
    const events = await db.select().from(repositoryRoutingEvents);
    assert.equal(events.length, 1); assert.equal(events[0]!.decisionId, decisionId);
  });

  test('confirmed associations are reused, removable, scoped and invalidated by stale repository metadata', async () => {
    const project = await alice('POST', '/api/projects', { name: 'Routing project', identifier: 'ROUTE' });
    assert.equal(project.status, 201);
    await alice('PATCH', `/api/tasks/${taskId}`, { projectId: project.body.id });
    await decide(); await change(0, { repositoryId: 'app' }); await decide(1);
    const next = async (projectId = project.body.id) => {
      const task = await alice('POST', '/api/tasks', { title: 'Refactor keyboard interactions', projectId });
      taskId = task.body.id;
      const comment = await alice('POST', `/api/tasks/${taskId}/comments`, { id: uuidv7(), content: '@lucid refactor keyboard interactions', invokeLucid: true });
      id = comment.body.lucidInvocation.id; token = uuidv7();
      await alice('POST', `/api/lucid/invocations/${id}`, { action: 'claim', claimToken: token });
    };
    await consent(); choice = 'r1'; await next();
    let result = (await decide()).body.routing;
    assert.equal(result.runs[0].repositoryId, 'app');
    let events = await db.select().from(repositoryRoutingEvents).where(eq(repositoryRoutingEvents.invocationId, id));
    assert.equal((events[0]!.event as any).result.method, 'association');
    assert.equal((await bob('POST', `/api/repository-routing/${id}/association`, { revision: 0, scope: `project:${project.body.id}`, kind: 'learned', remove: true })).status, 404);
    assert.equal((await alice('POST', `/api/repository-routing/${id}/association`, { revision: 0, scope: `project:${uuidv7()}`, kind: 'link', repositoryId: 'app-docs' })).status, 409);
    // A task-specific explicit link outranks the project's learned choice.
    assert.equal((await alice('POST', `/api/repository-routing/${id}/association`, { revision: 0, scope: `task:${taskId}`, kind: 'link', repositoryId: 'app-docs' })).status, 200);
    await change(0); result = (await decide(1)).body.routing;
    assert.equal(result.runs.at(-1).repositoryId, 'app-docs');
    events = await db.select().from(repositoryRoutingEvents).where(eq(repositoryRoutingEvents.invocationId, id));
    assert.ok(events.some((row) => (row.event as any).result?.method === 'linked'));
    await alice('POST', `/api/repository-routing/${id}/association`, { revision: 1, scope: `project:${project.body.id}`, kind: 'learned', remove: true });
    await next(); assert.equal((await decide()).body.routing.runs[0].repositoryId, 'app-docs');
    // No old example or destination crosses into a different project or repointed checkout.
    await change(0, { repositoryId: 'app' }); await decide(1); await next(null);
    assert.equal((await decide()).body.routing.runs[0].repositoryId, 'app-docs');
    await next();
    const stale = (await decide(0, { candidates: candidates.map((repo) => ({ ...repo, metadataRevision: 'changed' })) })).body.routing;
    assert.equal(stale.runs[0].repositoryId, 'app-docs');
    assert.ok((await db.select().from(repositoryAssociations)).length >= 2);
  });
  test('removing a learned association during inference prevents a start from stale evidence', async () => {
    await decide(); await change(0, { repositoryId: 'app' }); await decide(1); await consent();
    await change(1);
    let release!: () => void;
    gate = new Promise<void>((resolve) => { release = resolve; });
    const pending = decide(2);
    while (calls === 0) await new Promise((resolve) => setTimeout(resolve, 5));
    const removed = await alice('POST', `/api/repository-routing/${id}/association`, { revision: 2, scope: `task:${taskId}`, kind: 'learned', remove: true });
    assert.equal(removed.status, 200); release();
    const reply = await pending;
    assert.equal(reply.body.routing.state, 'needs_repository'); assert.equal(reply.body.routing.runs.length, 1);
  });
  test('tentative agent corrections never create confirmed learning', async () => {
    await consent(); await decide(); await change(0, { repositoryId: 'app-docs', claimToken: token, computerId }); await decide(1);
    assert.equal((await db.select().from(repositoryAssociations)).length, 0);
    const view = await alice('GET', `/api/repository-routing/${id}`);
    assert.deepEqual(view.body.learning.associations, []);
  });
  test('repeated routing failures create one private review task across retries, closure and self-trigger attempts', async () => {
    const makeFailure = async (targetTask?: string) => {
      if (targetTask) {
        const comment = await alice('POST', `/api/tasks/${targetTask}/comments`, { id: uuidv7(), content: '@lucid fix routing', invokeLucid: true });
        id = comment.body.lucidInvocation.id; token = uuidv7();
        await alice('POST', `/api/lucid/invocations/${id}`, { action: 'claim', claimToken: token });
      }
      const routing = (await decide()).body.routing;
      await progress(routing, 'failed');
    };
    await consent(); await makeFailure();
    await makeFailure(taskId); await makeFailure(taskId);
    const review = () => alice('POST', '/api/repository-routing/review', { computerId });
    const results = await Promise.all([review(), review()]);
    assert.equal(results.reduce((count, result) => count + result.body.created, 0), 1);
    let records = await db.select().from(repositoryRoutingReviews);
    assert.equal(records.length, 1);
    const reviewTask = records[0]!.taskId;
    const [task] = await db.select().from(tasks).where(eq(tasks.id, reviewTask));
    assert.equal(task!.projectId, null); assert.equal(task!.userId, ALICE.id);
    assert.ok(task!.description!.includes('tentative agent correction'));
    assert.equal((await review()).body.updated, 0);
    await makeFailure(reviewTask); await makeFailure(reviewTask); await makeFailure(reviewTask);
    assert.deepEqual((await review()).body, { created: 0, updated: 0 });
    await makeFailure(taskId); assert.equal((await review()).body.updated, 1);
    await alice('PATCH', `/api/tasks/${reviewTask}`, { status: 'completed' });
    await makeFailure(taskId); assert.deepEqual((await review()).body, { created: 0, updated: 0 });
    records = await db.select().from(repositoryRoutingReviews); assert.equal(records.length, 1);
    assert.equal((await bob('POST', '/api/repository-routing/review', { computerId })).status, 409);
  });
});
