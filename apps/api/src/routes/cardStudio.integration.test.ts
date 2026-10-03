import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  studioLocalDate,
  studioWeek,
  shiftStudioDate,
  StudioSnapshotSchema,
  WeeklyReviewSchema,
  HabitColorSchema,
  habitContributionSummary,
} from '@lucidity/shared';
import { as, ALICE, BOB, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';
import { isAppError } from '../lib/errors.js';

describe(
  'Card Studio account data and real migrations',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let app: Hono;
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      app = new Hono();
      // API-key requests use the real key verifier. Requests without a key have
      // the same signed-out Clerk context the application's middleware supplies.
      app.use('*', async (c, next) => {
        c.set('clerkAuth', (() => null) as unknown as typeof c.var.clerkAuth);
        await next();
      });
      app.onError((error, c) => {
        if (isAppError(error)) return c.json({ error: error.message }, error.statusCode);
        console.error(error);
        return c.json({ error: String(error) }, 500);
      });
      app.route('/api/card-studio', (await import('./cardStudio.js')).default);
    });
    beforeEach(async () =>
      resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> })
    );
    const root = '/api/card-studio';

    test('goals are hidden from older clients without changing canonical preferences', async () => {
      const alice = as(app, ALICE);
      const operation = {
        version: 1,
        id: uuidv7(),
        command: {
          type: 'preferences',
          changes: [{ type: 'add', id: 'goals' }],
        },
      };
      const current = await alice(
        'POST',
        root + '/sync?habitContributions=1&goals=1',
        operation,
      );
      assert.ok(current.body.preferences.order.includes('goals'));
      const old = await alice('GET', root + '?habitContributions=1');
      assert.ok(!old.body.preferences.order.includes('goals'));
      assert.ok(!('goals' in old.body.preferences.styles));
      const retry = await alice('POST', root + '/sync', operation);
      assert.ok(!retry.body.preferences.order.includes('goals'));
      await alice('PATCH', root + '/preferences', {
        type: 'add',
        id: 'habits',
      });
      assert.ok(
        (await alice('GET', root + '?goals=1')).body.preferences.order.includes(
          'goals',
        ),
      );
    });

    test('older mobile builds can read and sync without removing the new card from other devices', async () => {
      const alice = as(app, ALICE);
      const op = {
        version: 1,
        id: uuidv7(),
        command: { type: 'preferences', changes: [{ type: 'add', id: 'habit-contributions' }] },
      };
      const current = await alice('POST', root + '/sync?habitContributions=1', op);
      assert.ok(current.body.preferences.order.includes('habit-contributions'));
      const legacy = await alice('GET', root);
      assert.ok(!legacy.body.preferences.order.includes('habit-contributions'));
      assert.ok(!('habit-contributions' in legacy.body.preferences.styles));
      const retry = await alice('POST', root + '/sync', op);
      assert.ok(!retry.body.preferences.order.includes('habit-contributions'));
      await alice('PATCH', root + '/preferences', { type: 'add', id: 'habits' });
      const updated = await alice('GET', root + '?habitContributions=1');
      assert.ok(updated.body.preferences.order.includes('habit-contributions'));
      assert.ok(updated.body.preferences.order.includes('habits'));
      const olderWrite = await alice('POST', root + '/sync', {
        ...op,
        id: uuidv7(),
        command: {
          type: 'preferences',
          changes: [{ type: 'style', id: 'habits', style: 'glance' }],
        },
      });
      assert.ok(!olderWrite.body.preferences.order.includes('habit-contributions'));
      assert.ok(
        (await alice('GET', root + '?habitContributions=1')).body.preferences.order.includes(
          'habit-contributions'
        )
      );
    });

    test('the colour migration assigns existing habits once without changing check-ins', async () => {
      const alice = as(app, ALICE);
      const created = await alice('POST', root + '/habits', {
        name: 'Existing habit',
        goal: 'Keep this goal',
      });
      const day = studioLocalDate(new Date(), 'UTC');
      await db.insert(schema.habitCheckIns).values({ habitId: created.body.id, day });
      // Reproduce the exact pre-migration shape in this disposable test database.
      await db.execute(schema.sql`ALTER TABLE habits DROP COLUMN color`);
      await db.execute(
        schema.sql.raw(
          readFileSync(
            new URL(
              '../../../../packages/db/drizzle/0042_habit_contribution_colors.sql',
              import.meta.url
            ),
            'utf8'
          )
        )
      );
      const migrated = (await alice('GET', root)).body.habits[0];
      assert.ok(HabitColorSchema.safeParse(migrated.color).success);
      assert.equal(migrated.goal, 'Keep this goal');
      assert.deepEqual(migrated.days, [day]);
      assert.equal((await alice('GET', root)).body.habits[0].color, migrated.color);
    });

    test('new and existing habit cards share records, persistent colours and complete lifetime statistics', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const created = await alice('POST', root + '/habits', {
        name: 'Guitar',
        goal: 'A little music',
      });
      assert.equal(created.status, 201);
      const id = created.body.id;
      const color = created.body.color;
      assert.ok(HabitColorSchema.safeParse(color).success);
      const today = studioLocalDate(new Date(), 'UTC');
      // Seed real old history: the original view still reports only its last 90 days.
      await db
        .update(schema.habits)
        .set({
          createdAt: new Date(shiftStudioDate(today, -110) + 'T00:00:00Z'),
        })
        .where(schema.eq(schema.habits.id, id));
      await db.insert(schema.habitCheckIns).values(
        Array.from({ length: 105 }, (_, i) => ({
          habitId: id,
          day: shiftStudioDate(today, i - 104),
        }))
      );
      const first = StudioSnapshotSchema.parse((await alice('GET', root + '?timeZone=UTC')).body);
      const h = first.habits[0]!;
      assert.equal(h.color, color);
      assert.equal(h.days.length, 90);
      assert.equal(h.history!.days.length, 91);
      assert.equal(habitContributionSummary(h, today, 'UTC')!.total, 105);
      assert.equal(habitContributionSummary(h, today, 'UTC')!.longest, 105);
      await alice('PATCH', root + `/habits/${id}`, { name: 'Music' });
      const renamed = (await alice('GET', root)).body.habits[0];
      assert.equal(renamed.color, color, 'renaming never rerolls the colour');
      assert.equal(renamed.goal, 'A little music', 'partial edits preserve the existing goal');
      assert.equal(
        (await alice('PATCH', root + `/habits/${id}`, { color: 'teal' })).body.color,
        'teal'
      );
      assert.equal(
        (await alice('PATCH', root + `/habits/${id}`, { color: '#123456' })).status,
        400
      );
      assert.equal((await bob('PATCH', root + `/habits/${id}`, { color: 'blue' })).status, 404);
      assert.deepEqual((await bob('GET', root)).body.habits, []);
      await alice('PATCH', root + '/preferences', {
        type: 'add',
        id: 'habits',
      });
      await alice('PATCH', root + '/preferences', {
        type: 'add',
        id: 'habit-contributions',
      });
      await alice('PATCH', root + '/preferences', {
        type: 'remove',
        id: 'habit-contributions',
      });
      const final = (await alice('GET', root)).body;
      assert.ok(final.preferences.order.includes('habits'));
      assert.equal(final.habits[0].color, 'teal');
      assert.equal(final.habits[0].history.totalBefore, 14);
    });

    test('habit icons default for existing records, persist through partial edits, and respect ownership', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const created = await alice('POST', root + '/habits', { name: 'Read', color: 'amber' });
      assert.equal(created.status, 201);
      assert.equal(created.body.icon, 'check', 'older clients can still create habits');
      const path = root + `/habits/${created.body.id}`;
      const day = studioLocalDate(new Date(), 'UTC');
      await alice('PUT', path + '/check-in', { day, timeZone: 'UTC', checked: true });
      await db.execute(schema.sql`ALTER TABLE habits DROP COLUMN icon`);
      await db.execute(
        schema.sql.raw(
          readFileSync(
            new URL('../../../../packages/db/drizzle/0043_habit_icons.sql', import.meta.url),
            'utf8'
          )
        )
      );
      const migrated = (await alice('GET', root + '?timeZone=UTC')).body.habits[0];
      assert.equal(migrated.icon, 'check');
      assert.equal(migrated.color, 'amber');
      assert.deepEqual(migrated.days, [day]);
      assert.equal((await alice('PATCH', path, { icon: 'book' })).body.icon, 'book');
      await alice('PATCH', path, { name: 'Read daily', color: 'teal', archived: true });
      await alice('PATCH', path, { archived: false });
      const updated = (await alice('GET', root + '?timeZone=UTC')).body.habits[0];
      assert.equal(updated.icon, 'book', 'partial updates from old clients preserve the icon');
      assert.equal(updated.color, 'teal');
      assert.deepEqual(updated.days, [day]);
      assert.equal(
        (await alice('PATCH', path, { icon: 'https://example.com/icon.svg' })).status,
        400
      );
      assert.equal((await bob('PATCH', path, { icon: 'guitar' })).status, 404);
      assert.equal((await alice('GET', root)).body.habits[0].icon, 'book');
      assert.equal(
        (await alice('POST', root + '/habits', { name: 'Walk', icon: 'walk' })).body.icon,
        'walk'
      );
    });

    test('durable preference retries are atomic, isolated, and never reapply an old edit', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const op = {
        version: 1,
        id: uuidv7(),
        command: {
          type: 'preferences',
          changes: [
            { type: 'style', id: 'habits', style: 'glance' },
            { type: 'add', id: 'habits' },
          ],
        },
      };
      const repeated = await Promise.all(
        Array.from({ length: 4 }, () => alice('POST', root + '/sync', op))
      );
      repeated.forEach((result) => assert.equal(result.status, 200));
      repeated.forEach((result) => assert.deepEqual(result.body, repeated[0]!.body));
      const first = (await alice('GET', root)).body;
      assert.equal(first.revision, 1);
      assert.equal(first.preferences.styles.habits, 'glance');
      assert.ok(first.preferences.order.includes('habits'));
      const next = {
        version: 1,
        id: uuidv7(),
        command: {
          type: 'preferences',
          changes: [{ type: 'remove', id: 'habits' }],
        },
      };
      assert.equal((await alice('POST', root + '/sync', next)).status, 200);
      assert.equal((await alice('POST', root + '/sync', op)).status, 200);
      assert.ok(!(await alice('GET', root)).body.preferences.order.includes('habits'));
      assert.equal((await alice('POST', root + '/sync', { ...next, id: op.id })).status, 422);
      assert.equal((await bob('POST', root + '/sync', op)).status, 200);
      assert.ok((await bob('GET', root)).body.preferences.order.includes('habits'));
      const receipts = await db.select().from(schema.cardSyncReceipts);
      assert.equal(receipts.length, 3);
    });

    test('durable check-ins validate ownership and ignore retries after a newer uncheck', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const habit = (await alice('POST', root + '/habits', { name: 'Read' })).body;
      const day = studioLocalDate(new Date(), 'UTC');
      const op = {
        version: 1,
        id: uuidv7(),
        command: {
          type: 'check-in',
          habitId: habit.id,
          day,
          checked: true,
          timeZone: 'UTC',
        },
      };
      assert.equal((await bob('POST', root + '/sync', op)).status, 404);
      assert.equal((await alice('POST', root + '/sync', op)).status, 200);
      assert.deepEqual((await alice('GET', root)).body.habits[0].days, [day]);
      assert.equal(
        (
          await alice('POST', root + '/sync', {
            ...op,
            id: uuidv7(),
            command: { ...op.command, checked: false },
          })
        ).status,
        200
      );
      assert.equal((await alice('POST', root + '/sync', op)).status, 200);
      assert.deepEqual((await alice('GET', root)).body.habits[0].days, []);
      assert.equal(
        (
          await alice('POST', root + '/sync', {
            ...op,
            id: uuidv7(),
            command: { ...op.command, day: shiftStudioDate(day, 1) },
          })
        ).status,
        400
      );
      assert.equal((await db.select().from(schema.cardSyncReceipts)).length, 2);
    });

    test('authentication and task access are required for writes', async () => {
      assert.equal((await app.request(root)).status, 401);
      const taskId = uuidv7();
      await db.insert(schema.tasks).values({ id: taskId, userId: BOB.id, title: 'Private task' });
      const alice = as(app, ALICE);
      const denied = await alice('POST', root + '/focus', {
        id: uuidv7(),
        minutes: 25,
        taskId,
      });
      assert.ok(denied.status === 403 || denied.status === 404);
      assert.equal((await alice('GET', root)).body.focus.active, null);
      assert.equal(
        (
          await alice('PATCH', root + '/preferences', {
            type: 'add',
            id: 'unknown',
          })
        ).status,
        400
      );
    });

    test('concurrent preference edits merge, removal preserves data, and accounts stay separate', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const initial = await alice('GET', root);
      assert.equal(initial.status, 200);
      assert.ok(StudioSnapshotSchema.safeParse(initial.body).success);
      const results = await Promise.all([
        alice('PATCH', root + '/preferences', { type: 'add', id: 'habits' }),
        alice('PATCH', root + '/preferences', { type: 'add', id: 'focus' }),
        alice('PATCH', root + '/preferences', {
          type: 'style',
          id: 'habits',
          style: 'glance',
        }),
      ]);
      results.forEach((result) => assert.equal(result.status, 200));
      const prefs = (await alice('GET', root)).body.preferences;
      assert.ok(prefs.order.includes('habits') && prefs.order.includes('focus'));
      assert.equal(prefs.styles.habits, 'glance');
      await alice('POST', root + '/habits', {
        name: 'Read',
        goal: '20 minutes',
      });
      await alice('PATCH', root + '/preferences', {
        type: 'remove',
        id: 'habits',
      });
      const removed = (await alice('GET', root)).body;
      assert.equal(removed.habits.length, 1);
      assert.ok(!removed.preferences.order.includes('habits'));
      const other = (await bob('GET', root)).body;
      assert.deepEqual(other.preferences.order, ['attention', 'today', 'github']);
      assert.equal(other.habits.length, 0);
    });
    test('habit check-ins are idempotent and cannot read or modify another account', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const habit = await alice('POST', root + '/habits', {
        name: 'Read',
        goal: '20 minutes',
      });
      assert.equal(habit.status, 201);
      const path = `${root}/habits/${habit.body.id}`;
      const day = studioLocalDate(new Date(), 'Asia/Kolkata');
      const body = { day, timeZone: 'Asia/Kolkata', checked: true };
      assert.equal((await alice('PUT', path + '/check-in', body)).status, 204);
      assert.equal((await alice('PUT', path + '/check-in', body)).status, 204);
      assert.deepEqual(
        (await alice('GET', root + '?timeZone=Asia%2FKolkata')).body.habits[0].days,
        [day]
      );
      assert.equal((await bob('PUT', path + '/check-in', body)).status, 404);
      assert.equal((await bob('PATCH', path, { name: 'Stolen' })).status, 404);
      assert.equal(
        (
          await alice('PUT', path + '/check-in', {
            ...body,
            day: shiftStudioDate(day, 1),
          })
        ).status,
        400
      );
      assert.equal(
        (await alice('PUT', path + '/check-in', { ...body, day: '2026-02-30' })).status,
        400
      );
      await alice('PATCH', path, { archived: true });
      await alice('PATCH', path, { archived: false });
      assert.deepEqual(
        (await alice('GET', root + '?timeZone=Asia%2FKolkata')).body.habits[0].days,
        [day]
      );
    });
    test('one active focus session per account, repeatable actions and secure ownership', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const ids = [uuidv7(), uuidv7()];
      const starts = await Promise.all(
        ids.map((id) => alice('POST', root + '/focus', { id, minutes: 25 }))
      );
      assert.deepEqual(starts.map((res) => res.status).sort(), [201, 409]);
      const session = starts.find((res) => res.status === 201)!.body;
      assert.equal(
        (await alice('POST', root + '/focus', { id: session.id, minutes: 25 })).status,
        200
      );
      assert.equal(
        (await bob('PATCH', `${root}/focus/${session.id}`, { action: 'end' })).status,
        404
      );
      await db
        .update(schema.focusSessions)
        .set({ resumedAt: new Date(Date.now() - 65_000) })
        .where(schema.eq(schema.focusSessions.id, session.id));
      const pause = await alice('PATCH', `${root}/focus/${session.id}`, {
        action: 'pause',
      });
      assert.equal(pause.body.status, 'paused');
      assert.ok(pause.body.elapsedSeconds >= 65 && pause.body.elapsedSeconds < 68);
      assert.equal(
        (
          await alice('PATCH', `${root}/focus/${session.id}`, {
            action: 'pause',
          })
        ).body.elapsedSeconds,
        pause.body.elapsedSeconds
      );
      const resume = await alice('PATCH', `${root}/focus/${session.id}`, {
        action: 'resume',
      });
      assert.equal(resume.body.status, 'running');
      const end = await alice('PATCH', `${root}/focus/${session.id}`, {
        action: 'end',
      });
      assert.equal(end.body.status, 'ended');
      assert.equal((await alice('GET', root)).body.focus.active, null);
      assert.equal((await alice('GET', root)).body.focus.history.length, 1);
      assert.equal((await bob('GET', root)).body.focus.history.length, 0);
    });
    test('expired timers finish at their actual deadline when the app next opens', async () => {
      const alice = as(app, ALICE);
      const id = uuidv7();
      await alice('POST', root + '/focus', { id, minutes: 25 });
      const resumedAt = new Date(Date.now() - 3_600_000);
      await db
        .update(schema.focusSessions)
        .set({ resumedAt })
        .where(schema.eq(schema.focusSessions.id, id));
      const result = await alice('GET', root);
      assert.equal(result.body.focus.active, null);
      const session = result.body.focus.history[0];
      assert.equal(session.status, 'completed');
      assert.equal(session.elapsedSeconds, 1500);
      assert.equal(Date.parse(session.endedAt), resumedAt.getTime() + 1_500_000);
      assert.equal(
        (await alice('POST', root + '/focus', { id: uuidv7(), minutes: 50 })).status,
        201
      );
    });
    test('weekly totals use local boundaries, paginate details and exclude other users', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const week = studioWeek(studioLocalDate(new Date(), 'Asia/Kolkata'));
      const mondayUtc = Date.parse(week.start + 'T00:00:00Z');
      await db.insert(schema.tasks).values(
        Array.from({ length: 55 }, (_, i) => ({
          id: uuidv7(),
          userId: ALICE.id,
          title: `Finished ${i}`,
          status: 'completed' as const,
          completedAt: new Date(mondayUtc - 3_600_000),
        }))
      );
      await db.insert(schema.tasks).values([
        {
          id: uuidv7(),
          userId: BOB.id,
          title: 'Private to Bob',
          status: 'completed',
          completedAt: new Date(mondayUtc),
        },
        {
          id: uuidv7(),
          userId: ALICE.id,
          title: 'Previous Sunday locally',
          status: 'completed',
          completedAt: new Date(mondayUtc - 6 * 3_600_000),
        },
        {
          id: uuidv7(),
          userId: ALICE.id,
          title: 'Following Monday locally',
          status: 'completed',
          completedAt: new Date(Date.parse(week.end + 'T00:00:00Z') - 3_600_000),
        },
      ]);
      const review = await alice('GET', root + '/weekly?timeZone=Asia%2FKolkata');
      assert.equal(review.status, 200);
      assert.ok(WeeklyReviewSchema.safeParse(review.body).success);
      assert.equal(review.body.total, 55);
      assert.equal(review.body.days[0].count, 55);
      assert.equal(review.body.projects[0].count, 55);
      assert.equal(review.body.tasks.length, 50);
      assert.equal(review.body.nextOffset, 50);
      const page = await alice('GET', root + '/weekly?timeZone=Asia%2FKolkata&offset=50');
      assert.equal(page.body.tasks.length, 5);
      assert.equal(page.body.total, 55);
      assert.equal(page.body.nextOffset, null);
      assert.equal((await bob('GET', root + '/weekly?timeZone=Asia%2FKolkata')).body.total, 1);
      assert.equal((await alice('GET', root + '/weekly?timeZone=invalid')).status, 400);
    });
  }
);
