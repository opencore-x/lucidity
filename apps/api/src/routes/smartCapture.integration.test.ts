import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { Hono } from 'hono';
import { JevDecisionClient } from '@lucidity/decisions';
import { createCaptureContext } from '@lucidity/shared';
import type { DecisionClient, DecisionQuestion, DecisionRequest, DecisionResult, AnswerFor } from '@lucidity/decisions';
import { ALICE, BOB, CAROL, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';

describe('backend smart capture with real migrations', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let db: (typeof import('../lib/db.js'))['db'];
  let s: typeof import('@lucidity/db');
  let processNext: typeof import('../smartCapture/worker.js')['processNextCapture'];
  let calls: number;
  let beforeAnswer: (() => Promise<void>) | undefined;
  let fail: false | 'unavailable' | 'authentication' | 'billing' | 'rate_limit';
  let lastState: unknown;
  const client: DecisionClient = {
    async evaluate<Q extends Record<string, DecisionQuestion>>(request: DecisionRequest<Q>): Promise<DecisionResult<Q>> {
      calls++; lastState = request.state; await beforeAnswer?.();
      if (fail) return { ok: false, reason: fail, elapsedMs: 1 };
      const choices: Record<string, string> = { intent: 'single', project: 'project_0', date: 'date_0', duplicate: 'task_0' };
      const answers = Object.fromEntries(Object.keys(request.questions).map(key => [key, {
        type: 'choice', choice: choices[key], confidence: 1, probabilities: {},
      }])) as { [K in keyof Q]: AnswerFor<Q[K]> };
      return { ok: true, model: 'scripted', elapsedMs: 1, answers, costUsd: 0.001 };
    },
  };
  // Keep integration deadlines ahead of the database clock; fixed historical
  // dates belong in the pure parser tests, since apply now rejects past dates.
  const nextWednesday = new Date();
  nextWednesday.setUTCDate(nextWednesday.getUTCDate() + 7 + (3 - nextWednesday.getUTCDay() + 7) % 7);
  nextWednesday.setUTCHours(17, 0, 0, 0);
  const sunday = new Date(nextWednesday);
  sunday.setUTCDate(sunday.getUTCDate() + 4); sunday.setUTCHours(12, 30, 0, 0);
  const captureContext = { capturedAt: nextWednesday.toISOString(), timeZone: 'Asia/Kolkata', source: 'app' };
  before(async () => {
    setTestEnv();
    process.env.LUCIDITY_BILLING_ADMIN_IDS = ALICE.id;
    process.env.JEV_CAPTURE_ENABLED = 'true';
    process.env.AI_GATEWAY_API_KEY = 'synthetic-test-key';
    process.env.JEV_CAPTURE_DAILY_LIMIT = '100';
    db = (await import('../lib/db.js')).db;
    s = await import('@lucidity/db');
    app = (await import('../app.js')).createApp().app;
    processNext = (await import('../smartCapture/worker.js')).processNextCapture;
  });
  beforeEach(async () => {
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> }, { betaAccess: false });
    calls = 0; beforeAnswer = undefined; fail = false; lastState = undefined;
  });
  const work = (dailyLimit = 100) => processNext({ client, dailyLimit });
  const grant = async (overrides: Record<string, unknown> = {}) => {
    for (const key of ['startsAt', 'endsAt']) if (typeof overrides[key] === 'string') overrides[key] = new Date(overrides[key] as string);
    const [created] = await db.insert(s.featureGrants).values({
      id: uuidv7(), feature: 'smart_capture', userId: ALICE.id, source: 'complimentary',
      monthlyLimit: 10, reason: 'Synthetic test', grantedBy: ALICE.id, ...overrides,
    }).returning();
    return created!;
  };
  const project = async (userId = ALICE.id, organizationId?: string, key = 'HLTH') => {
    const id = uuidv7();
    await db.insert(s.projects).values({ id, userId, name: 'Health', key, organizationId });
    return id;
  };
  const create = async (overrides: Record<string, unknown> = {}, actor = ALICE) => {
    const result = await as(app, actor)('POST', '/api/tasks', { title: 'Walk on Sunday at 6 pm', captureContext, ...overrides });
    assert.equal(result.status, 201, JSON.stringify(result.body)); return result.body;
  };
  const jobs = () => db.select().from(s.captureJobs).orderBy(s.asc(s.captureJobs.createdAt));
  const review = (id: string, action: string, actor = ALICE) => as(app, actor)('POST', `/api/tasks/${id}/analysis`, { action });

  test('worker deadlines follow queued captures, provider cooldowns and interrupted leases', async () => {
    const { nextCaptureAt } = await import('../smartCapture/worker.js');
    assert.equal(await nextCaptureAt(), null);
    await grant(); await create();
    const now = Date.now();
    const available = new Date(now + 60_000), resume = new Date(now + 900_000);
    await db.update(s.captureJobs).set({ availableAt: available });
    assert.equal(await nextCaptureAt(), available.getTime());
    await db.update(s.captureServiceState).set({ pausedUntil: resume });
    assert.equal(await nextCaptureAt(), resume.getTime());
    await db.update(s.captureJobs).set({ status: 'processing', leaseUntil: new Date(now + 1800_000) });
    assert.equal(await nextCaptureAt(), now + 1800_000);
    await db.update(s.captureJobs).set({ status: 'ready' });
    assert.equal(await nextCaptureAt(), null, 'completed work schedules no retry');
  });

  test('a Fast mode task keeps what was heard, is analysed when Jev read it, and lists as spoken', async () => {
    await grant();
    const said = { ...captureContext, analyze: true, heard: "let's create a new task call it by a new car", readBy: 'jev' };
    const spoken = await create({ title: 'Buy a new car', captureContext: said });
    await create({ title: 'Typed on the keyboard' });
    assert.equal(spoken.captureContext.heard, said.heard);
    assert.equal(spoken.captureContext.readBy, 'jev');
    const listed = await as(app, ALICE)('GET', '/api/tasks?spoken=true');
    assert.deepEqual(listed.body.tasks.map((t: { title: string }) => t.title), ['Buy a new car']);
    assert.ok((await jobs()).some((j) => j.taskId === spoken.id), 'queued for smart capture');
  });

  test('Fast mode instructions are recorded for the review, per person, for two weeks', async () => {
    const event = (id: string) => ({ id, mode: 'fast', heard: 'open projects', handledBy: 'phone', did: 'navigate', ms: 2, screen: 'dash', outcome: 'done' });
    const first = uuidv7();
    assert.equal((await as(app, ALICE)('POST', '/api/command-events', event(first))).status, 202, 'not recorded without the grant');
    await grant();
    const old = uuidv7();
    await db.insert(s.commandEvents).values({ ...event(old), userId: ALICE.id, createdAt: new Date(Date.now() - 15 * 86_400_000) });
    const kept = uuidv7();
    assert.equal((await as(app, ALICE)('POST', '/api/command-events', event(kept))).status, 201);
    assert.equal((await as(app, ALICE)('PATCH', `/api/command-events/${kept}`, { outcome: 'undone' })).status, 200);
    assert.equal((await as(app, BOB)('PATCH', `/api/command-events/${kept}`, { outcome: 'done' })).status, 404, 'not someone else\'s');
    const mine = await as(app, ALICE)('GET', '/api/command-events');
    assert.deepEqual(mine.body.events.map((e: { id: string; outcome: string }) => [e.id, e.outcome]), [[kept, 'undone']], 'older than 14 days is pruned');
    assert.deepEqual((await as(app, BOB)('GET', '/api/command-events')).body.events, []);
  });

  test('an instruction keeps how it was read: its turn, rule, target, what was open and what Jev said', async () => {
    await grant();
    const id = uuidv7();
    const turnId = uuidv7();
    const task = uuidv7();
    const traced = {
      id, mode: 'fast', heard: 'close the task', handledBy: 'phone', did: 'back', outcome: 'done',
      turnId, step: 0, rule: 'taskEdit:close',
      target: { kind: 'task', id: task, title: 'Run test on every K-series model' },
      context: { sheetTaskId: task, sheetTaskTitle: 'Run test on every K-series model', screenTitle: 'Dashboard' },
      jev: { calls: [{ action: 'edit@0.80' }], attempts: 1, gatherMs: 500, jevMs: 800 },
    };
    assert.equal((await as(app, ALICE)('POST', '/api/command-events', traced)).status, 201);
    const [row] = (await as(app, ALICE)('GET', '/api/command-events')).body.events;
    assert.equal(row.turnId, turnId);
    assert.equal(row.rule, 'taskEdit:close');
    assert.deepEqual(row.context.sheetTaskId, task);
    assert.deepEqual(row.jev.calls, [{ action: 'edit@0.80' }]);
  });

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
    assert.equal(result.body.date.dueDate, sunday.toISOString().replace('.000Z', 'Z'));
    const attempts = await Promise.all([review(task.id, 'apply'), review(task.id, 'apply')]);
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 409]);
    const updated = await as(app, ALICE)('GET', `/api/tasks/${task.id}`);
    assert.equal(updated.body.projectId, destination);
    assert.equal(updated.body.dueDate, sunday.toISOString());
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

  test('nothing is queued or sent until the person agrees, and withdrawing stops a queued capture', async () => {
    await db.delete(s.aiConsents).where(s.eq(s.aiConsents.userId, ALICE.id));
    await grant();
    await create();
    assert.equal((await jobs()).length, 0, 'a grant without an answer queues nothing');
    assert.deepEqual((await as(app, ALICE)('GET', '/api/smart-capture/consent')).body,
      { available: true, granted: null, decidedAt: null });
    assert.equal((await as(app, CAROL)('GET', '/api/smart-capture/consent')).body.available, false);
    // An API key is an automation; only the signed-in person can answer.
    assert.equal((await as(app, ALICE)('PUT', '/api/smart-capture/consent', { granted: true })).status, 403);
    assert.equal((await as(app, ALICE)('GET', '/api/smart-capture/access')).body.eligible, false);

    const { recordAiConsent } = await import('../lib/aiConsent.js');
    assert.equal((await recordAiConsent(ALICE.id, true)).granted, true);
    await create();
    assert.equal((await jobs()).length, 1);
    assert.equal((await recordAiConsent(ALICE.id, false)).granted, false);
    await work(); assert.equal(calls, 0, 'withdrawn before the worker ran');
    assert.equal((await jobs())[0]?.status, 'skipped');
    await create();
    assert.equal((await jobs()).length, 1, 'and nothing new is queued');
  });

  test('revocation and expiry after capture prevent provider calls', async () => {
    const g = await grant(); const task = await create();
    assert.equal((await as(app, ALICE)('POST', `/api/smart-capture/grants/${g.id}/revoke`, {})).status, 404);
    await db.update(s.featureGrants).set({ revokedAt: new Date() }).where(s.eq(s.featureGrants.id, g.id));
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
    assert.equal(locked.body, null); assert.equal(calls, 0);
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
    assert.equal(deleted.taskId, task.id); // retained until Trash expires
    assert.equal(deleted.status, 'deleted'); assert.equal(deleted.charged, true);
    assert.equal(deleted.suggestions, null);
    await create(); await work(); assert.equal(calls, 1);
  });

  test('resolved failures release user allowance, while the daily provider fuse counts attempts', async () => {
    await grant({ monthlyLimit: 1 }); await create(); fail = 'unavailable'; await work(1);
    assert.equal((await jobs())[0]?.charged, false);
    fail = false; await create();
    // The brief outage pause expires before the daily fuse is evaluated.
    await db.update(s.captureServiceState).set({ pausedUntil: null });
    await work(1);
    assert.equal(calls, 1);
    assert.equal((await jobs())[1]?.reason, 'service_limit');
  });

  test('expired worker leases never repeat an indeterminate request or replenish quota', async () => {
    await grant({ monthlyLimit: 1 }); await create();
    await db.execute(s.sql`select id from claim_task_capture(100)`);
    await db.update(s.captureJobs).set({ leaseUntil: new Date(0) });
    await create(); await work(); await work();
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
  const organization = async (name: string) => {
    const id = uuidv7();
    await db.insert(s.organizations).values({ id, name, handle: `team-${id}`, createdBy: ALICE.id, inviteToken: id });
    await db.insert(s.organizationMembers).values({ id: uuidv7(), organizationId: id, userId: ALICE.id, role: 'owner' });
    return id;
  };

  test('personal grants offer company project names, never their descriptions or tasks', async () => {
    const org = await organization('Client B');
    const pid = await project(ALICE.id, org);
    await db.update(s.projects).set({ name: 'Client B rollout', description: 'Confidential merger' }).where(s.eq(s.projects.id, pid));
    await create({ projectId: pid, title: 'Walk through secret company acquisition' });
    // A colleague's personal project shared with Alice: also a name only.
    const shared = await project(BOB.id, undefined, 'BOBP');
    await db.update(s.projects).set({ name: 'Bob garden', description: 'Bob private notes' }).where(s.eq(s.projects.id, shared));
    await db.insert(s.projectMembers).values({ id: uuidv7(), projectId: shared, userId: ALICE.id, access: 'edit', invitedBy: BOB.id });
    const ownProject = await project();
    await db.update(s.projects).set({ description: 'Own description' }).where(s.eq(s.projects.id, ownProject));
    await grant();
    await create(); await work();
    const sent = JSON.stringify(lastState);
    assert.ok(sent.includes('Health') && sent.includes('Own description'));
    assert.ok(sent.includes('Client B rollout') && sent.includes('Bob garden'));
    assert.ok(!sent.includes('Confidential') && !sent.includes('Bob private notes'));
    assert.ok(!sent.includes('acquisition'), 'company task titles never become duplicate candidates');
    // The closest name is offered first, and applying files the Inbox capture into the company.
    const capture = await create({ title: 'Client B rollout checklist' }); await work();
    const suggestion = await as(app, ALICE)('GET', `/api/tasks/${capture.id}/analysis`);
    assert.equal(suggestion.body.project?.id, pid);
    assert.equal((await review(capture.id, 'apply')).status, 200);
    assert.equal((await as(app, ALICE)('GET', `/api/tasks/${capture.id}`)).body.projectId, pid);
    await create({ projectId: pid });
    assert.equal(await work(), false); // A task captured inside the company still needs its grant.
    await create({ projectId: ownProject }); await work();
    assert.deepEqual((lastState as { projects: unknown[] }).projects, []);
  });

  test('sponsored context excludes other companies, all procurement, and guests', async () => {
    const org = await organization('Client A');
    const other = await organization('Client B');
    const pid = await project(ALICE.id, org);
    const otherProject = await project(ALICE.id, other);
    const procurement = await project(ALICE.id, org, 'PROC');
    await db.update(s.projects).set({ key: 'PROC' }).where(s.eq(s.projects.id, procurement));
    await create({ projectId: otherProject, title: 'Walk through secret Client B acquisition' });
    const request = await create({ projectId: procurement, title: 'Walk for confidential procurement' });
    await db.insert(s.requests).values({ id: uuidv7(), taskId: request.id, organizationId: org, isPrivate: true });
    await db.insert(s.organizationMembers).values({ id: uuidv7(), organizationId: org, userId: BOB.id, role: 'guest' });
    await db.insert(s.projectMembers).values({ id: uuidv7(), projectId: pid, userId: BOB.id, access: 'edit', invitedBy: ALICE.id });
    await grant({ userId: undefined, organizationId: org, source: 'sponsored' });
    await create({ projectId: pid }, BOB);
    assert.equal((await jobs()).length, 0);
    await create({ projectId: pid }); await work();
    assert.ok(!JSON.stringify(lastState).includes('acquisition'));
    assert.ok(!JSON.stringify(lastState).includes('procurement'));
    assert.deepEqual((lastState as { projects: unknown[] }).projects, []);
  });

  test('structured/internal captures cost nothing; automated raw captures require explicit opt-in', async () => {
    const pid = await project(); await grant();
    for (const source of ['mcp', 'watch', 'daemon', 'api'])
      await create({ captureContext: { ...captureContext, source } });
    await create({ captureContext: undefined });
    await create({ captureContext: { ...captureContext, analyze: false } });
    await create({ projectId: pid, dueDate: '2026-12-01T00:00:00Z' });
    assert.equal((await jobs()).length, 0);
    await create({ captureContext: { ...captureContext, source: 'mcp', analyze: true } });
    await work(); assert.equal(calls, 1);
  });

  for (const failure of ['authentication', 'billing', 'rate_limit'] as const) {
    test(`${failure} pauses all workers, preserves queued jobs, and retries after cooldown`, async () => {
      await grant(); await create(); await create(); fail = failure;
      assert.equal(await work(), false);
      for (let i = 0; i < 5; i++) assert.equal(await work(), false);
      assert.equal(calls, 1);
      assert.equal((await jobs()).filter(j => j.status === 'pending').length, 2);
      assert.equal((await jobs()).filter(j => j.charged).length, 0);
      assert.equal((await db.select().from(s.captureAttempts)).length, 1); // Real failed calls still count toward the spending fuse.
      const first = (await jobs())[0]!;
      const poll = await as(app, ALICE)('GET', `/api/tasks/${first.taskId}/analysis`);
      assert.ok(poll.body.pollAfterMs > 2000);
      await db.update(s.captureServiceState).set({ pausedUntil: null });
      await db.update(s.captureJobs).set({ availableAt: new Date(0) });
      fail = false; await work(); await work(); assert.equal(calls, 3);
      assert.equal((await jobs()).filter(j => j.status === 'ready').length, 2);
    });
  }


  for (const failure of ['5xx', 'network', 'timeout', 'invalid_response'] as const) {
    test(`${failure} leaves one terminal job and pauses the remaining queue without replay`, async () => {
      await grant();
      for (let i = 0; i < 5; i++) await create();
      const broken = new JevDecisionClient({
        apiKey: 'synthetic-test-key', timeoutMs: 10,
        fetch: async (_input, init) => {
          calls++;
          if (failure === 'network') throw new Error('Synthetic network error');
          if (failure === 'timeout') return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(new Error('Synthetic timeout')), { once: true });
          });
          return new Response('{}', { status: failure === '5xx' ? 503 : 200 });
        },
      });
      assert.equal(await processNext({ client: broken, dailyLimit: 100 }), false);
      await Promise.all(Array.from({ length: 5 }, () => work()));
      assert.equal(calls, 1);
      const rows = await jobs();
      const failed = rows.find(j => j.status === 'failed')!;
      assert.equal(failed.reason, failure === '5xx' || failure === 'network' ? 'unavailable' : failure);
      assert.equal(failed.charged, false);
      assert.equal(rows.filter(j => j.status === 'pending').length, 4);
      assert.equal((await db.select().from(s.captureAttempts)).length, 1);
      const [state] = await db.select().from(s.captureServiceState);
      assert.equal(state!.failures, 1);
      assert.ok(state!.pausedUntil!.getTime() > Date.now() + 20_000);
      const poll = await as(app, ALICE)('GET', `/api/tasks/${rows.find(j => j.status === 'pending')!.taskId}/analysis`);
      assert.ok(poll.body.pollAfterMs > 2000);
      // Service recovers. Only untouched captures run; the uncertain job is never replayed.
      await db.update(s.captureServiceState).set({ pausedUntil: null });
      while (await work()) { /* drain */ }
      assert.equal(calls, 5);
      assert.equal((await jobs()).filter(j => j.status === 'ready').length, 4);
      assert.equal((await jobs()).find(j => j.id === failed.id)?.status, 'failed');
      assert.equal((await db.select().from(s.captureAttempts)).length, 5);
    });
  }

  test('repeated outages back off exponentially without shortening a longer shared pause', async () => {
    await grant(); await create(); await create(); fail = 'unavailable';
    await work();
    await db.update(s.captureServiceState).set({ pausedUntil: null });
    await work();
    const [state] = await db.select().from(s.captureServiceState);
    assert.equal(state!.failures, 2);
    assert.ok(state!.pausedUntil!.getTime() > Date.now() + 50_000);
    const tomorrow = new Date(Date.now() + 86_400_000);
    await db.update(s.captureServiceState).set({ pausedUntil: tomorrow });
    await db.execute(s.sql`select pause_capture_service('unavailable')`);
    assert.equal((await db.select().from(s.captureServiceState))[0]!.pausedUntil!.getTime(), tomorrow.getTime());
  });

  test('a late successful response does not reset a newer outage cooldown', async () => {
    await grant(); await create();
    beforeAnswer = async () => { await db.execute(s.sql`select pause_capture_service('unavailable')`); };
    await work();
    assert.equal((await db.select().from(s.captureServiceState))[0]!.failures, 1);
  });

  test('unexpected post-send errors keep the indeterminate reservation and pause the queue', async () => {
    await grant(); await create(); await create();
    beforeAnswer = async () => { throw new Error('Synthetic unclassified provider error'); };
    assert.equal(await work(), false);
    assert.equal(await work(), false);
    assert.equal(calls, 1);
    const rows = await jobs();
    assert.equal(rows[0]!.reason, 'processing_failed'); assert.equal(rows[0]!.charged, true);
    assert.equal(rows[1]!.status, 'pending');
  });

  test('the daily cap defers jobs until the next UTC day without skipping them permanently', async () => {
    await grant(); await create(); await create();
    await work(1); await work(1); assert.equal(calls, 1);
    assert.equal((await jobs()).filter(j => j.status === 'pending').length, 1);
    assert.equal(await work(1), false);
    // Advance the ledger day without changing the machine clock.
    await db.update(s.captureAttempts).set({ reservedAt: new Date(Date.now() - 86_400_000) });
    await db.update(s.captureServiceState).set({ pausedUntil: null });
    await db.update(s.captureJobs).set({ availableAt: new Date(0) });
    await work(1); assert.equal(calls, 2);
  });

  test('pending captures use a replacement grant and disabled workers do not request polling', async () => {
    const old = await grant(); const task = await create();
    process.env.JEV_CAPTURE_ENABLED = 'false';
    try {
      assert.equal((await as(app, ALICE)('GET', `/api/tasks/${task.id}/analysis`)).body.pollAfterMs, null);
    } finally { process.env.JEV_CAPTURE_ENABLED = 'true'; }
    await db.update(s.featureGrants).set({ revokedAt: new Date() }).where(s.eq(s.featureGrants.id, old.id));
    const replacement = await grant();
    await work(); assert.equal(calls, 1);
    assert.equal((await jobs())[0]?.grantId, replacement.id);
  });

  test('null suggestions do not reset dates or consume project numbers and racing dismiss cannot hide undo', async () => {
    const pid = await project(); await grant(); const task = await create(); await work();
    await db.update(s.captureJobs).set({ suggestions: { project: null, date: null, notices: [] } });
    assert.equal((await review(task.id, 'apply')).status, 409);
    assert.equal((await db.select().from(s.projects).where(s.eq(s.projects.id, pid)))[0]?.nextTaskNumber, 1);
    const next = await create(); await work();
    assert.equal((await review(next.id, 'apply')).status, 200);
    assert.equal((await review(next.id, 'dismiss')).status, 409);
    assert.equal((await review(next.id, 'undo')).status, 200);
    const done = await create(); await work();
    assert.equal((await review(done.id, 'apply')).status, 200);
    assert.equal((await review(done.id, 'acknowledge')).status, 200);
  });

  test('billing administration requires a human operator session and validates recipients', async () => {
    assert.equal((await as(app, ALICE)('GET', '/api/smart-capture/grants/')).status, 404);
    const sessionApp = new Hono();
    let sessionId: string | undefined = 'test_session';
    await db.update(s.users).set({ clerkId: 'test_operator', avatarUrl: 'fixture' }).where(s.eq(s.users.id, ALICE.id));
    sessionApp.use('*', async (c, next) => {
      c.set('clerkAuth', (() => ({ userId: 'test_operator', sessionId })) as never);
      await next();
    });
    sessionApp.route('/api/smart-capture', (await import('./smartCapture.js')).smartCaptureRouter);
    const input = { userId: ALICE.id, source: 'complimentary', monthlyLimit: 10, reason: 'Test human grant' };
    const send = (body: unknown) => sessionApp.request('/api/smart-capture/grants/', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    });
    assert.equal((await send({ ...input, userId: uuidv7() })).status, 404);
    assert.equal((await send({ ...input, userId: undefined, organizationId: uuidv7() })).status, 404);
    sessionId = undefined;
    assert.equal((await send(input)).status, 404);
    sessionId = 'test_session';
    assert.equal((await send(input)).status, 201);
  });

  test('app and web Inbox captures get project suggestions while explicit Inbox choices remain locked', async () => {
    const pid = await project(); await grant();
    for (const source of ['app', 'web'] as const) {
      const fromInbox = await create({ projectId: undefined, captureContext: createCaptureContext(source, { projectId: undefined }) });
      await work();
      assert.equal((await as(app, ALICE)('GET', `/api/tasks/${fromInbox.id}/analysis`)).body.project?.id, pid);
      const chosenInbox = await create({ projectId: null, captureContext: createCaptureContext(source, { projectId: null }) });
      await work();
      assert.equal((await as(app, ALICE)('GET', `/api/tasks/${chosenInbox.id}/analysis`)).body.project, undefined);
    }
  });

  test('explicit Inbox/no-date choices suppress proposals, and stale queued dates cannot be applied', async () => {
    await project(); await grant();
    const locked = await create({ captureContext: { ...captureContext, lockedFields: ['project', 'date'] } });
    await work();
    const reviewData = await as(app, ALICE)('GET', `/api/tasks/${locked.id}/analysis`);
    assert.equal(reviewData.body.project, undefined); assert.equal(reviewData.body.date, undefined);
    const old = await create({ title: 'Walk tomorrow', captureContext: { ...captureContext, capturedAt: '2020-01-01T12:00:00Z' } });
    await work();
    assert.equal((await as(app, ALICE)('GET', `/api/tasks/${old.id}/analysis`)).body.date, undefined);
    const recent = await create(); await work();
    const [job] = await db.select().from(s.captureJobs).where(s.eq(s.captureJobs.taskId, recent.id));
    const suggestions = job!.suggestions as { date: { dueDate: string; localDate: string } };
    suggestions.date.dueDate = '2020-01-01T00:00:00Z'; suggestions.date.localDate = '2020-01-01';
    await db.update(s.captureJobs).set({ suggestions }).where(s.eq(s.captureJobs.id, job!.id));
    assert.equal((await review(recent.id, 'apply')).status, 409);
  });

});
