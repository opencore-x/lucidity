import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import type { Hono } from 'hono';
import type { DecisionClient } from '@lucidity/decisions';
import { ALICE, BOB, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';

describe('Fast AI beta allowance against real migrations', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let db: (typeof import('../lib/db.js'))['db'];
  let s: typeof import('@lucidity/db');
  let meter: typeof import('../lib/fastAiUsage.js');
  let work: typeof import('../smartCapture/worker.js')['processNextCapture'];
  let calls = 0;
  let cost: number | undefined = 0.001;
  let failure: 'timeout' | 'rate_limit' | undefined;
  const client: DecisionClient = { async evaluate(request) {
    calls++;
    if (failure) return { ok: false, reason: failure, elapsedMs: 1 };
    const answers = Object.fromEntries(Object.keys(request.questions).map(key => [key,
      { type: 'choice', choice: key === 'action' ? 'navigate' : key === 'destination' ? 'dest_0' : 'none', confidence: 1, probabilities: {} }]));
    return { ok: true, model: 'scripted', answers: answers as never, elapsedMs: 1, costUsd: cost };
  } };
  before(async () => {
    setTestEnv();
    process.env.JEV_CAPTURE_ENABLED = 'true';
    process.env.AI_GATEWAY_API_KEY = 'synthetic-test-key';
    process.env.JEV_CAPTURE_DAILY_LIMIT = '100';
    db = (await import('../lib/db.js')).db;
    s = await import('@lucidity/db');
    meter = await import('../lib/fastAiUsage.js');
    work = (await import('../smartCapture/worker.js')).processNextCapture;
    app = (await import('../app.js')).createApp({ commandClient: client }).app;
  });
  beforeEach(async () => {
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> });
    calls = 0; cost = 0.001; failure = undefined;
  });
  const command = (actor = ALICE) => as(app, actor)('POST', '/api/commands', {
    text: 'open the dashboard', timeZone: 'UTC', capturedAt: new Date().toISOString(), single: true,
  });
  const reserve = (user = ALICE, id = uuidv7(), limit = 1000) =>
    db.execute(s.sql`select reserve_fast_ai(${user.id}::uuid, ${id}::uuid, 'command', ${limit}) as result`);
  const fill = async (costMicros = 1_000_000) => {
    await db.insert(s.fastAiUsage).values({ id: uuidv7(), userId: ALICE.id, source: 'command', reservedMicros: 10000, costMicros, settledAt: new Date() });
  };
  const request = { state: 'test', questions: { intent: { type: 'boolean' as const, instructions: 'test' } } };

  test('existing beta accounts and new signups get access without invite records, but still need consent', async () => {
    assert.equal((await db.select().from(s.featureGrants)).length, 3);
    const id = uuidv7();
    await db.insert(s.users).values({ id, email: 'new@harness.test', name: 'New' });
    assert.equal((await db.select().from(s.featureGrants).where(s.eq(s.featureGrants.userId, id))).length, 1);
    assert.equal((await command()).status, 200);
    await db.delete(s.aiConsents).where(s.eq(s.aiConsents.userId, BOB.id));
    assert.equal((await command(BOB)).body.code, 'ai_consent_required');
    assert.equal(calls, 1);
  });

  test('usage reports only this account’s percentage and a UTC Monday reset, with no money fields', async () => {
    await fill(500_000);
    const response = await as(app, ALICE)('GET', '/api/smart-capture/usage');
    assert.equal(response.status, 200);
    assert.equal(response.body.windows[0].usedPercent, 50);
    const reset = new Date(response.body.windows[0].resetsAt);
    assert.equal(reset.getUTCDay(), 1); assert.equal(reset.getUTCHours(), 0);
    assert.equal((await as(app, BOB)('GET', '/api/smart-capture/usage')).body.windows[0].usedPercent, 0);
    assert.doesNotMatch(JSON.stringify(response.body), /micros|usd|cost|userId|email/i);
    assert.equal((await app.request('/api/smart-capture/usage')).status, 401);
  });

  test('parallel reservations cannot overspend, replay a token, or cross account balances', async () => {
    await fill(990_000);
    assert.ok((await as(app, ALICE)('GET', '/api/smart-capture/access')).body.remaining > 0,
      'exactly one full reservation remaining still allows a call');
    const ids = Array.from({ length: 12 }, () => uuidv7());
    const outcomes = await Promise.all(ids.map(id => reserve(ALICE, id)));
    assert.equal(outcomes.filter(r => r.rows[0]?.result === 'allowed').length, 1);
    const winner = ids[outcomes.findIndex(r => r.rows[0]?.result === 'allowed')]!;
    assert.equal((await reserve(ALICE, winner)).rows[0]?.result, 'duplicate');
    assert.equal((await reserve(BOB)).rows[0]?.result, 'allowed');
    assert.equal((await command()).status, 429); assert.equal(calls, 0);
    assert.equal((await as(app, ALICE)('GET', '/api/smart-capture/access')).body.remaining, 0);
  });

  test('less than one reservation remaining blocks access before the percentage reaches 100', async () => {
    await fill(990_001);
    const usage = await as(app, ALICE)('GET', '/api/smart-capture/usage');
    assert.ok(usage.body.windows[0].usedPercent > 99 && usage.body.windows[0].usedPercent < 100);
    const access = await as(app, ALICE)('GET', '/api/smart-capture/access');
    assert.equal(access.body.remaining, 0);
    assert.equal(access.body.resetsAt, usage.body.windows[0].resetsAt);
    assert.equal((await command()).body.code, 'weekly_limit');
    assert.equal(calls, 0);
  });

  test('spend from the former allowance remains counted and blocks further calls', async () => {
    await fill(2_000_000);
    assert.equal((await as(app, ALICE)('GET', '/api/smart-capture/usage')).body.windows[0].usedPercent, 200);
    assert.equal((await command()).body.code, 'weekly_limit');
    assert.equal(calls, 0);
  });

  test('actual costs release holds, settlement is idempotent, unknown costs and timeouts keep holds', async () => {
    const metered = meter.meteredDecisionClient(client, { userId: ALICE.id, source: 'command', dailyLimit: 100 });
    await metered.evaluate(request);
    let rows = await db.select().from(s.fastAiUsage);
    assert.equal(rows[0]!.costMicros, 1000);
    await db.execute(s.sql`select settle_fast_ai(${rows[0]!.id}::uuid, 0)`);
    assert.equal((await db.select().from(s.fastAiUsage))[0]!.costMicros, 1000);
    cost = undefined; await metered.evaluate(request);
    failure = 'timeout'; await metered.evaluate(request);
    failure = 'rate_limit'; await metered.evaluate(request);
    rows = await db.select().from(s.fastAiUsage);
    assert.equal(rows.filter(r => r.costMicros === null).length, 2);
    assert.equal(rows.filter(r => r.costMicros === 0).length, 1);
    assert.equal((await meter.fastAiUsage(ALICE.id)).windows[0]!.usedPercent, 2.1);
    assert.equal((await db.select().from(s.captureAttempts)).length, 4);
  });

  test('provider exceptions retain reservations and unexpected pricing stops new admissions', async () => {
    const broken = meter.meteredDecisionClient({ evaluate: async () => { throw new Error('network'); } }, { userId: ALICE.id, source: 'command', dailyLimit: 100 });
    await assert.rejects(broken.evaluate(request), /network/);
    assert.equal((await meter.fastAiUsage(ALICE.id)).windows[0]!.usedPercent, 1);
    cost = 0.02;
    await meter.meteredDecisionClient(client, { userId: ALICE.id, source: 'command', dailyLimit: 100 }).evaluate(request);
    assert.equal((await reserve(BOB)).rows[0]?.result, 'service_paused');
  });

  test('the daily fuse is reserved before concurrent command calls and every retry', async () => {
    const outcomes = await Promise.all(Array.from({ length: 10 }, () => reserve(ALICE, uuidv7(), 2)));
    assert.equal(outcomes.filter(r => r.rows[0]?.result === 'allowed').length, 2);
    process.env.JEV_CAPTURE_DAILY_LIMIT = '3';
    try { failure = 'rate_limit'; assert.equal((await command()).status, 429); assert.equal(calls, 1); }
    finally { process.env.JEV_CAPTURE_DAILY_LIMIT = '100'; }
  });

  test('weekly resets ignore last week’s spend even when the server timezone differs', async () => {
    await fill();
    await db.execute(s.sql`update fast_ai_usage set reserved_at = fast_ai_week_start() - interval '1 second'`);
    assert.equal((await meter.fastAiUsage(ALICE.id)).windows[0]!.usedPercent, 0);
    assert.equal((await command()).status, 200);
  });

  test('Smart Capture shares command spend, counts its daily slot once, and cannot refund through deletion', async () => {
    const create = () => as(app, ALICE)('POST', '/api/tasks', { title: 'Review the project on Sunday',
      captureContext: { capturedAt: new Date().toISOString(), timeZone: 'UTC', source: 'app' } });
    const task = await create(); assert.equal(task.status, 201);
    await work({ client, dailyLimit: 100 });
    assert.equal(calls, 1);
    assert.equal((await db.select().from(s.captureAttempts)).length, 1);
    await db.delete(s.tasks).where(s.eq(s.tasks.id, task.body.id));
    assert.equal((await meter.fastAiUsage(ALICE.id)).windows[0]!.usedPercent, 0.1);
    await fill(); await create();
    await work({ client, dailyLimit: 100 });
    assert.equal(calls, 1);
    assert.ok((await db.select().from(s.captureJobs)).some(j => j.reason === 'quota_exhausted'));
  });
});
