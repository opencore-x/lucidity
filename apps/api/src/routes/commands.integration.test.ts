import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import type { Hono } from 'hono';
import { localDays, type AnswerFor, type DecisionClient, type DecisionQuestion, type DecisionRequest, type DecisionResult } from '@lucidity/decisions';
import { ALICE, CAROL, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';

type Item = { option: string; kind: string; title?: string; name?: string; onScreen: number | null; added?: string };
type State = { text: string; items: Item[]; projects: { option: string; name: string }[]; clauses?: string[] };

describe('Jev commands against real migrations', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let app: Hono;
  let db: (typeof import('../lib/db.js'))['db'];
  let s: typeof import('@lucidity/db');
  let script: (state: State) => Record<string, string | undefined>;
  let states: State[];
  const client: DecisionClient = {
    async evaluate<Q extends Record<string, DecisionQuestion>>(request: DecisionRequest<Q>): Promise<DecisionResult<Q>> {
      const state = request.state as unknown as State;
      states.push(state);
      const picks = script(state);
      const answers = Object.fromEntries(Object.keys(request.questions).map((key) => {
        const choice = picks[key] ?? 'none';
        return [key, { type: 'choice', choice, confidence: 1, probabilities: { [choice]: 1 } }];
      })) as { [K in keyof Q]: AnswerFor<Q[K]> };
      return { ok: true, model: 'scripted', elapsedMs: 1, answers };
    },
  };
  const item = (state: State, match: (i: Item) => boolean) => state.items.find(match)?.option ?? 'none';
  const now = () => ({ capturedAt: new Date().toISOString(), timeZone: 'Asia/Kolkata' });

  before(async () => {
    setTestEnv();
    process.env.JEV_CAPTURE_ENABLED = 'true';
    process.env.AI_GATEWAY_API_KEY = 'synthetic-test-key';
    process.env.JEV_CAPTURE_DAILY_LIMIT = '100';
    db = (await import('../lib/db.js')).db;
    s = await import('@lucidity/db');
    app = (await import('../app.js')).createApp({ commandClient: client }).app;
  });

  let dentist: string;
  let ink: string;
  let office: string;
  let secret: string;
  beforeEach(async () => {
    await resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> }, { betaAccess: false });
    states = [];
    office = uuidv7();
    await db.insert(s.projects).values({ id: office, userId: ALICE.id, name: 'Office', key: 'OFF' });
    dentist = uuidv7();
    ink = uuidv7();
    secret = uuidv7();
    const endOfToday = new Date(Date.parse(localDays(new Date().toISOString(), 'Asia/Kolkata').start) + 12 * 3600_000);
    await db.insert(s.tasks).values([
      { id: dentist, userId: ALICE.id, title: 'Call the dentist', dueDate: endOfToday },
      { id: ink, userId: ALICE.id, title: 'Order printer ink', projectId: office, createdAt: new Date(Date.parse(localDays(new Date().toISOString(), 'Asia/Kolkata', -1).start) + 6 * 3600_000) },
      { id: secret, userId: CAROL.id, title: 'Carol’s dentist appointment' },
    ]);
    await db.insert(s.featureGrants).values({
      id: uuidv7(), feature: 'smart_capture', userId: ALICE.id, source: 'complimentary',
      monthlyLimit: 10, reason: 'Synthetic test', grantedBy: ALICE.id,
    });
  });

  test('needs a grant, like smart capture', async () => {
    script = () => ({ action: 'navigate', destination: 'dest_0' });
    const res = await as(app, CAROL)('POST', '/api/commands', { text: 'go to the dashboard', ...now() });
    assert.equal(res.status, 403);
    assert.equal(states.length, 0, 'no provider call without a grant');
  });

  test('a granted account that has not agreed is asked, and nothing is sent', async () => {
    await db.delete(s.aiConsents).where(s.eq(s.aiConsents.userId, ALICE.id));
    script = () => ({ action: 'navigate', destination: 'dest_0' });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'go to the dashboard', ...now() });
    assert.equal(res.status, 403);
    assert.equal(res.body.code, 'ai_consent_required');
    assert.equal(states.length, 0, 'no provider call without consent');
    const carol = await as(app, CAROL)('POST', '/api/commands', { text: 'go to the dashboard', ...now() });
    assert.equal(carol.body.code, undefined, 'no grant is still "not available", not a question');
  });

  test('finds a task by its words and returns a runnable step, metered against the daily cap', async () => {
    script = (st) => ({ action: 'complete', item: item(st, (i) => !!i.title?.includes('dentist')) });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'complete the dentist one', ...now() });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.step, { kind: 'complete', task: { id: dentist, title: 'Call the dentist' } });
    assert.equal(res.body.reply, 'Completed “Call the dentist”.');
    assert.equal(res.body.trace.calls[0].action, 'complete@1.00', 'what Jev answered comes back for the record');
    assert.equal(res.body.trace.attempts, 1);
    const titles = states[0]!.items.map((i) => i.title ?? i.name);
    assert.ok(!titles.includes('Carol’s dentist appointment'), 'another person’s task never reaches Jev');
    const [{ n }] = await db.select({ n: s.sql<number>`count(*)::int` }).from(s.captureAttempts) as [{ n: number }];
    assert.equal(n, 1);
  });

  test('screen positions, recent steps and named days all become candidates', async () => {
    script = (st) => ({ action: 'open', item: item(st, (i) => i.onScreen === 1) });
    const res = await as(app, ALICE)('POST', '/api/commands', {
      text: 'open the first one here', ...now(),
      screen: { name: 'today', items: [{ kind: 'task', id: ink, title: 'Order printer ink' }, { kind: 'task', id: secret, title: 'x' }] },
    });
    assert.equal(res.body.step.kind, 'open');
    assert.equal(res.body.step.item.id, ink);
    assert.ok(!states[0]!.items.some((i) => i.title === 'Carol’s dentist appointment'), 'a screen item the caller cannot read is dropped');

    script = (st) => ({ action: 'open', item: item(st, (i) => !!i.added?.startsWith('yesterday')) });
    const yesterday = await as(app, ALICE)('POST', '/api/commands', { text: 'open what I added yesterday', ...now() });
    assert.equal(yesterday.body.step.item?.id, ink);
  });

  test('relative reminders require a capable phone and leave task writes to that phone', async () => {
    script = (st) => ({ action: 'edit', edit: 'remind', item: item(st, (i) => i.title === 'Call the dentist') });
    const request = { text: 'remind me about call the dentist the day before at 10pm', ...now(), single: true };
    const legacy = await as(app, ALICE)('POST', '/api/commands', request);
    assert.equal(legacy.body.step.kind, 'unclear');
    assert.match(legacy.body.reply, /Update Lucidity/);
    const capable = await as(app, ALICE)('POST', '/api/commands', { ...request, supportsRecurringReminders: true });
    assert.deepEqual(capable.body.step, { kind: 'remind_recurring', task: { id: dentist, title: 'Call the dentist' }, rule: { daysBefore: 1, time: '22:00' } });
    const [unchanged] = await db.select().from(s.tasks).where(s.eq(s.tasks.id, dentist));
    assert.equal(unchanged!.recurringReminder, null);
    assert.equal(unchanged!.reminderAt, null);
  });

  test('a question about tasks is answered from the database in the person’s zone', async () => {
    script = () => ({ action: 'list', scope: 'today' });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'what is due today', ...now() });
    assert.equal(res.body.step.kind, 'list');
    assert.deepEqual(res.body.step.tasks.map((t: { id: string }) => t.id), [dentist]);
    assert.equal(res.body.reply, 'Due today: “Call the dentist”.');
  });

  test('a list the phone read gets the same answer as Jev’s, with no model call', async () => {
    const day = (offset: number) => new Date(Date.parse(localDays(new Date().toISOString(), 'Asia/Kolkata', offset).start) + 12 * 3600_000);
    await db.insert(s.tasks).values([
      { id: uuidv7(), userId: ALICE.id, title: 'File the return', dueDate: day(-2) },
      { id: uuidv7(), userId: ALICE.id, title: 'Book the cab', dueDate: day(1) },
      { id: uuidv7(), userId: ALICE.id, title: 'Renew the domain', dueDate: day(3), projectId: office },
      { id: uuidv7(), userId: CAROL.id, title: 'Carol’s late thing', dueDate: day(-2) },
    ]);
    const questions = {
      today: ['which tasks are due today', 'how many tasks are due today'],
      tomorrow: ['what is due tomorrow', 'how many tasks are due tomorrow'],
      week: ['which tasks are due this week', 'how many are due this week'],
      overdue: ['which tasks are overdue', 'how many tasks are overdue'],
      inbox: ['what is in my inbox', 'how many task do I have in inbox'],
    };
    const direct = new Map<string, { step: unknown; reply: string }>();
    for (const [list, texts] of Object.entries(questions)) for (const text of texts) {
      const res = await as(app, ALICE)('POST', '/api/commands', { text, list, ...now() });
      assert.equal(res.status, 200, text);
      assert.deepEqual(res.body.rest, [], text);
      assert.equal(res.body.trace, undefined, text);
      direct.set(text, { step: res.body.step, reply: res.body.reply });
    }
    assert.equal(states.length, 0, 'no provider call');
    const [{ n }] = await db.select({ n: s.sql<number>`count(*)::int` }).from(s.captureAttempts) as [{ n: number }];
    assert.equal(n, 0, 'nothing counted against the daily cap');
    assert.equal(direct.get('which tasks are overdue')!.reply, 'Overdue: “File the return”.');
    assert.equal(direct.get('how many tasks are overdue')!.reply, 'One task overdue: “File the return”.');
    assert.match(direct.get('how many task do I have in inbox')!.reply, /^3 tasks open in your Inbox: /);

    for (const [list, texts] of Object.entries(questions)) for (const text of texts) {
      script = () => ({ action: 'list', scope: list });
      const res = await as(app, ALICE)('POST', '/api/commands', { text, ...now() });
      assert.deepEqual({ step: res.body.step, reply: res.body.reply }, direct.get(text), text);
    }
  });

  test('a list the phone read is still only for accounts with Fast AI', async () => {
    script = () => ({});
    const res = await as(app, CAROL)('POST', '/api/commands', { text: 'what is overdue', list: 'overdue', ...now() });
    assert.equal(res.status, 403);
  });

  test('"how many" is answered with a count of the whole set, then the first few', async () => {
    script = () => ({ action: 'list', scope: 'inbox' });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'How many tasks do I have in my inbox?', ...now() });
    assert.equal(res.body.reply, 'One task open in your Inbox: “Call the dentist”.');
    script = () => ({ action: 'list', scope: 'overdue' });
    const none = await as(app, ALICE)('POST', '/api/commands', { text: 'how many tasks are overdue', ...now() });
    assert.equal(none.body.reply, 'Nothing is overdue.');
  });

  test('several instructions hand back the clauses still to run', async () => {
    script = (st) => ({ split: st.clauses ? 'split' : undefined, action: 'navigate', destination: 'dest_4' });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'go to projects and then open the first task', ...now() });
    assert.deepEqual(res.body.step, { kind: 'navigate', destination: 'projects' });
    assert.deepEqual(res.body.rest, ['open the first task']);
    const again = await as(app, ALICE)('POST', '/api/commands', { text: 'go to projects and then open the first task', single: true, ...now() });
    assert.deepEqual(again.body.rest, []);
  });

  test('the daily provider cap is shared with smart capture', async () => {
    process.env.JEV_CAPTURE_DAILY_LIMIT = '1';
    try {
      script = () => ({ action: 'navigate', destination: 'dest_0' });
      assert.equal((await as(app, ALICE)('POST', '/api/commands', { text: 'go home', ...now() })).status, 200);
      assert.equal((await as(app, ALICE)('POST', '/api/commands', { text: 'go home', ...now() })).status, 429);
    } finally {
      process.env.JEV_CAPTURE_DAILY_LIMIT = '100';
    }
  });

  test('a task named by its words gets a comment in the words after "saying"', async () => {
    script = (st) => ({
      action: 'edit', edit: 'comment', item: item(st, (i) => i.title === 'Order printer ink'),
      words: (st as unknown as { words?: { option: string; words: string }[] }).words?.find((w) => w.words === 'Get the black one')?.option,
    });
    const res = await as(app, ALICE)('POST', '/api/commands', { text: 'add a comment to order printer ink saying get the black one', ...now(), single: true });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.step, { kind: 'comment', task: { id: ink, title: 'Order printer ink' }, text: 'Get the black one' });
  });

  test('a milestone from another project than the task is refused, not applied', async () => {
    const launch = uuidv7();
    await db.insert(s.milestones).values({ id: launch, projectId: office, userId: ALICE.id, name: 'Q3 launch' });
    script = (st) => ({ action: 'edit', edit: 'milestone', item: item(st, (i) => i.title === 'Call the dentist'), milestone: 'm_0' });
    const refused = await as(app, ALICE)('POST', '/api/commands', { text: 'add call the dentist to the Q3 launch milestone', ...now(), single: true });
    assert.equal(refused.body.step.kind, 'unclear', 'the dentist task is in the Inbox');
    script = (st) => ({ action: 'edit', edit: 'milestone', item: item(st, (i) => i.title === 'Order printer ink'), milestone: 'm_0' });
    const moved = await as(app, ALICE)('POST', '/api/commands', { text: 'add order printer ink to the Q3 launch milestone', ...now(), single: true });
    assert.deepEqual(moved.body.step, { kind: 'set_milestone', task: { id: ink, title: 'Order printer ink' }, milestoneId: launch, milestoneName: 'Q3 launch' });
  });
});
