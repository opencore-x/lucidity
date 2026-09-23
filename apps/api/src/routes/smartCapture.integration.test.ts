import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import type { Hono } from 'hono';
import type { DecisionClient, DecisionQuestion, DecisionRequest, DecisionResult, AnswerFor } from '@lucidity/decisions';
import { ALICE, BOB, CAROL, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';

describe('backend smart capture with real migrations', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let db: (typeof import('../lib/db.js'))['db'];
  let s: typeof import('@lucidity/db');
  let processNext: typeof import('../smartCapture/worker.js')['processNextCapture'];
  let calls: number;
  let beforeAnswer: (() => Promise<void>) | undefined;
  let fail: boolean;
  let lastState: unknown;
  const client: DecisionClient = {
    async evaluate<Q extends Record<string, DecisionQuestion>>(request: DecisionRequest<Q>): Promise<DecisionResult<Q>> {
      calls++; lastState = request.state; await beforeAnswer?.();
      if (fail) return { ok: false, reason: 'unavailable', elapsedMs: 1 };
      const choices: Record<string, string> = { intent: 'single', project: 'project_0', date: 'date_0', duplicate: 'task_0' };
      const answers = Object.fromEntries(Object.keys(request.questions).map(key => [key, {
        type: 'choice', choice: choices[key], confidence: 1, probabilities: {},
      }])) as { [K in keyof Q]: AnswerFor<Q[K]> };
      return { ok: true, model: 'scripted', elapsedMs: 1, answers, costUsd: 0.001 };
    },
  };
  const captureContext = { capturedAt: '2026-09-23T17:00:00Z', timeZone: 'Asia/Kolkata', source: 'app' };
  before(async () => {
    setTestEnv();
    process.env.LUCIDITY_BILLING_ADMIN_IDS = ALICE.id;
    process.env.JEV_CAPTURE_ENABLED = 'true';
    db = (await import('../lib/db.js')).db;
    s = await import('@lucidity/db');
    app = (await import('../app.js')).createApp().app;
    processNext = (await import('../smartCapture/worker.js')).processNextCapture;
  });
  beforeEach(async () => {
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    calls = 0; beforeAnswer = undefined; fail = false; lastState = undefined;
  });
  const work = (dailyLimit = 100) => processNext({ client, dailyLimit });
  const grant = async (overrides: Record<string, unknown> = {}) => {
    const result = await as(app, ALICE)('POST', '/api/smart-capture/grants/', {
      userId: ALICE.id, source: 'complimentary', monthlyLimit: 10, reason: 'Synthetic test', ...overrides,
    });
    assert.equal(result.status, 201, JSON.stringify(result.body));
    return result.body;
  };
  const project = async (userId = ALICE.id, organizationId?: string) => {
    const id = uuidv7();
    await db.insert(s.projects).values({ id, userId, name: 'Health', key: 'HLTH', organizationId });
    return id;
  };
  const create = async (overrides: Record<string, unknown> = {}, actor = ALICE) => {
    const result = await as(app, actor)('POST', '/api/tasks', { title: 'Walk on Sunday at 6 pm', captureContext, ...overrides });
    assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body;
  };
  const jobs = () => db.select().from(s.captureJobs).orderBy(s.asc(s.captureJobs.createdAt));
  const review = (id: string, action: string, actor = ALICE) => as(app, actor)('POST', `/api/tasks/${id}/analysis`, { action });

  test('ordinary free users save tasks but cannot enqueue or grant themselves premium access', async () => {
    await create({ isPaid: true, monthlyLimit: 999999 });
    assert.equal((await jobs()).length, 0);
    assert.equal(await work(), false); assert.equal(calls, 0);
    for (const path of ['/api/smart-capture/grants/', '/api/smart-capture/grants/anything/revoke']) {
      assert.equal((await as(app, BOB)('POST', path, { userId: BOB.id })).status, 404);
    }
    assert.equal((await as(app, BOB)('GET', '/api/smart-capture/grants/')).status, 404);
    const access = await as(app, ALICE)('GET', '/api/smart-capture/access');
    assert.equal(access.body.eligible, false); assert.equal(access.body.remaining, 0);
  });

  test('one capture creates one job, offers fields, applies atomically, and undoes without deleting duplicates', async () => {
    const destination = await project();
    const duplicate = await create({ title: 'Walk on Sunday at 6 pm' }); // no grant yet
    await grant();
    const task = await create();
    assert.equal((await jobs()).length, 1);
    await work(); assert.equal(calls, 1);
    const result = await as(app, ALICE)('GET', `/api/tasks/${task.id}/analysis`);
    assert.equal(result.body.status, 'ready');
    assert.equal(result.body.project.id, destination);
    assert.equal(result.body.duplicate.id, duplicate.id);
    assert.equal(result.body.date.dueDate, '2026-09-27T12:30:00Z');
    const attempts = await Promise.all([review(task.id, 'apply'), review(task.id, 'apply')]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    const updated = await as(app, ALICE)('GET', `/api/tasks/${task.id}`);
    assert.equal(updated.body.projectId, destination);
    assert.equal(updated.body.dueDate, '2026-09-27T12:30:00.000Z');
    assert.equal(updated.body.reminderAt, null);
    assert.equal(updated.body.title, task.title);
    assert.equal(updated.body.taskNumber, 1);
    assert.equal((await jobs()).length, 1); // applying never enqueues itself
    const undone = await review(task.id, 'undo');
    assert.equal(undone.status, 200, JSON.stringify(undone.body));
    assert.equal(undone.body.projectId, null); assert.equal(undone.body.dueDate, null);
    assert.deepEqual(undone.body.previousIdentifiers, ['HLTH-1']);
    assert.equal((await as(app, ALICE)('GET', `/api/tasks/${duplicate.id}`)).status, 200);
    assert.equal((await review(task.id, 'undo')).status, 409);
  });

  test('concurrent workers cannot exceed the monthly allowance', async () => {
    await grant({ monthlyLimit: 2 });
    await Promise.all(Array.from({ length: 7 }, (_, i) => create({ title: `Walk ${i} on Sunday` })));
    await Promise.all(Array.from({ length: 10 }, () => work()));
    assert.equal(calls, 2);
    const rows = await jobs();
    assert.equal(rows.filter(j => j.charged).length, 2);
    assert.equal(rows.filter(j => j.reason === 'quota_exhausted').length, 5);
    const access = await as(app, ALICE)('GET', '/api/smart-capture/access');
    assert.equal(access.body.remaining, 0);
    assert.equal((await create({ title: 'Still saves after quota' })).status, 'pending');
  });

  test('revocation and expiry after capture prevent provider calls', async () => {
    const g = await grant(); const task = await create();
    assert.equal((await as(app, ALICE)('POST', `/api/smart-capture/grants/${g.id}/revoke`, {})).status, 200);
    await work(); assert.equal(calls, 0);
    assert.equal((await jobs())[0]?.status, 'skipped');
    assert.equal((await as(app, ALICE)('GET', `/api/tasks/${task.id}`)).status, 200);
    await grant({ startsAt: '2020-01-01T00:00:00Z', endsAt: '2020-02-01T00:00:00Z' });
    await create(); assert.equal((await jobs()).length, 1);
  });

  test('manual edits during evaluation or after application survive delayed results and undo', async () => {
    await grant(); const task = await create();
    beforeAnswer = async () => {
      await as(app, ALICE)('PATCH', `/api/tasks/${task.id}`, { title: 'User edited this' });
    };
    await work();
    assert.equal((await jobs())[0]?.status, 'stale');
    assert.equal((await review(task.id, 'apply')).status, 409);
    beforeAnswer = undefined;
    const another = await create(); await work();
    assert.equal((await review(another.id, 'apply')).status, 200);
    await as(app, ALICE)('PATCH', `/api/tasks/${another.id}`, { dueDate: '2026-12-01T10:00:00Z' });
    assert.equal((await review(another.id, 'undo')).status, 409);
    const saved = await as(app, ALICE)('GET', `/api/tasks/${another.id}`);
    assert.equal(saved.body.dueDate, '2026-12-01T10:00:00.000Z');
    assert.equal(saved.body.dueDatePrecision, null);
    assert.equal((await review(another.id, 'dismiss')).status, 200);
    assert.equal((await as(app, ALICE)('GET', `/api/tasks/${another.id}/analysis`)).body.status, 'dismissed');
  });

  test('explicit fields are preserved and access changes hide saved candidate names', async () => {
    const destination = await project();
    await grant();
    const explicit = await create({ projectId: destination, dueDate: '2026-11-01T00:00:00Z' });
    await work();
    const locked = await as(app, ALICE)('GET', `/api/tasks/${explicit.id}/analysis`);
    assert.equal(locked.body.project, undefined); assert.equal(locked.body.date, undefined);
    assert.equal((await as(app, CAROL)('GET', `/api/tasks/${explicit.id}/analysis`)).status, 403);
    await db.insert(s.projectMembers).values({ id: uuidv7(), projectId: destination, userId: BOB.id, access: 'edit', invitedBy: ALICE.id });
    assert.equal((await as(app, BOB)('GET', `/api/tasks/${explicit.id}/analysis`)).body, null);
    assert.equal((await review(explicit.id, 'apply', BOB)).status, 404);
    const task = await create(); await work();
    await db.update(s.projects).set({ isArchived: true }).where(s.eq(s.projects.id, destination));
    const hidden = await as(app, ALICE)('GET', `/api/tasks/${task.id}/analysis`);
    assert.equal(hidden.body.project, undefined);
    assert.equal((await review(task.id, 'apply')).status, 409);
  });

  test('task deletion does not restore used quota and removes saved suggestion content', async () => {
    await grant({ monthlyLimit: 1 }); const task = await create(); await work();
    await as(app, ALICE)('DELETE', `/api/tasks/${task.id}`);
    const [deleted] = await jobs();
    assert.equal(deleted.taskId, null); assert.equal(deleted.charged, true);
    assert.equal(deleted.suggestions, null);
    await create(); await work(); assert.equal(calls, 1);
  });

  test('resolved failures release user allowance, while the daily provider fuse counts attempts', async () => {
    await grant({ monthlyLimit: 1 }); await create(); fail = true; await work(1);
    assert.equal((await jobs())[0]?.charged, false);
    fail = false; await create(); await work(1);
    assert.equal(calls, 1);
    assert.equal((await jobs())[1]?.reason, 'service_limit');
  });

  test('expired worker leases never repeat an indeterminate request or replenish quota', async () => {
    await grant({ monthlyLimit: 1 }); await create();
    await db.execute(s.sql`select id from claim_task_capture(100)`);
    await db.update(s.captureJobs).set({ leaseUntil: new Date(0) });
    await create(); await work();
    const rows = await jobs();
    assert.equal(rows[0].reason, 'interrupted'); assert.equal(rows[0].charged, true);
    assert.equal(rows[1].reason, 'quota_exhausted'); assert.equal(calls, 0);
  });

  test('sponsored organizations enforce pool/member caps and never include personal Inbox context', async () => {
    const orgId = uuidv7();
    await db.insert(s.organizations).values({ id: orgId, name: 'Team', handle: 'team', createdBy: ALICE.id, inviteToken: 'synthetic-invite' });
    for (const u of [ALICE, BOB]) await db.insert(s.organizationMembers).values({ id: uuidv7(), organizationId: orgId, userId: u.id, role: 'member' });
    const pid = await project(ALICE.id, orgId);
    await create({ title: 'Private walk about sensitive personal subject' });
    await grant({ userId: undefined, organizationId: orgId, source: 'sponsored', monthlyLimit: 2, memberLimit: 1 });
    await create({ projectId: pid }); await create({ projectId: pid }); await create({ projectId: pid }, BOB);
    await create({ title: 'Personal Inbox task with no personal grant' }, BOB);
    assert.equal((await jobs()).length, 3);
    while (await work()) { /* drain synthetic jobs */ }
    assert.equal(calls, 2);
    assert.ok(!JSON.stringify(lastState).includes('sensitive personal'));
    assert.equal((await jobs()).filter(j => j.charged).length, 2);
    const access = await as(app, BOB)('GET', `/api/smart-capture/access?project_id=${pid}`);
    assert.equal(access.body.remaining, 0);
    assert.equal((await as(app, BOB)('GET', '/api/smart-capture/access')).body.eligible, false);
  });
});
