import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  ALICE,
  BOB,
  as,
  hasDb,
  setTestEnv,
  resetDatabase,
} from '../test/harness.js';
import { isAppError } from '../lib/errors.js';

describe(
  'project requests commit atomically and retry without duplicates',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let app: Hono;
    let orgId: string;
    before(async () => {
      setTestEnv();
      db = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      app = new Hono();
      app.onError((error, c) =>
        isAppError(error)
          ? c.json({ error: error.code }, error.statusCode)
          : c.json({ error: 'unexpected' }, 500),
      );
      app.route('/api/projects', (await import('./projects.js')).default);
    });
    beforeEach(async () => {
      await resetDatabase(
        db as unknown as { execute: (sql: string) => Promise<unknown> },
      );
      orgId = uuidv7();
      await db
        .insert(schema.organizations)
        .values({
          id: orgId,
          name: 'OpenCore',
          handle: 'opencore',
          createdBy: ALICE.id,
          inviteToken: uuidv7(),
        });
      await db
        .insert(schema.organizationMembers)
        .values({
          id: uuidv7(),
          organizationId: orgId,
          userId: ALICE.id,
          role: 'owner',
        });
    });
    const bundle = () => ({
      operationId: uuidv7(),
      plan: {
        name: 'vacation',
        description: 'Goa, departing 1 December 2026.',
        organizationId: orgId,
        tasks: [
          {
            title: 'Pack clothes',
            description: null,
            dueDate: null,
            subtasks: [
              { title: 'Pack swimwear', description: null, dueDate: null },
              {
                title: 'Pack shoes',
                description: null,
                dueDate: '2026-11-30T18:00:00+05:30',
              },
            ],
          },
        ],
      },
    });
    test('saves the interpreted name, correct organization and linked task hierarchy together', async () => {
      const input = bundle();
      const response = await as(app, ALICE)(
        'POST',
        '/api/projects/capture',
        input,
      );
      assert.equal(response.status, 201, JSON.stringify(response.body));
      assert.equal(response.body.id, input.operationId);
      assert.equal(response.body.name, 'vacation');
      assert.equal(response.body.organizationId, orgId);
      const rows = await db.select().from(schema.tasks);
      assert.equal(rows.length, 3);
      const root = rows.find((row) => row.parentTaskId === null)!;
      assert.equal(root.taskNumber, 1);
      assert.equal(response.body.nextTaskNumber, 2);
      assert.ok(rows.every((row) => row.projectId === input.operationId));
      assert.ok(
        rows
          .filter((row) => row.parentTaskId)
          .every((row) => row.parentTaskId === root.id),
      );
      assert.equal(
        rows.find((row) => row.title === 'Pack shoes')!.dueDate!.toISOString(),
        '2026-11-30T12:30:00.000Z',
      );
    });
    test('concurrent submissions and a lost-response retry create one project and one set of tasks', async () => {
      const input = bundle();
      const results = await Promise.all(
        Array.from({ length: 5 }, () =>
          as(app, ALICE)('POST', '/api/projects/capture', input),
        ),
      );
      assert.ok(
        results.every(
          (result) => result.status === 200 || result.status === 201,
        ),
        JSON.stringify(results),
      );
      assert.equal(
        (await as(app, ALICE)('POST', '/api/projects/capture', input)).status,
        200,
      );
      assert.equal((await db.select().from(schema.projects)).length, 1);
      assert.equal((await db.select().from(schema.tasks)).length, 3);
    });
    test('invalid plans, foreign organizations and another creator’s operation ID never write', async () => {
      const input = bundle();
      // Unknown/non-member organizations deliberately return 404 to avoid disclosure.
      assert.equal(
        (await as(app, BOB)('POST', '/api/projects/capture', input)).status,
        404,
      );
      assert.equal(
        (
          await as(app, ALICE)('POST', '/api/projects/capture', {
            ...input,
            plan: { ...input.plan, name: ' ' },
          })
        ).status,
        400,
      );
      assert.equal((await db.select().from(schema.projects)).length, 0);
      await as(app, ALICE)('POST', '/api/projects/capture', input);
      assert.equal(
        (
          await as(app, BOB)('POST', '/api/projects/capture', {
            ...input,
            plan: { ...input.plan, organizationId: null },
          })
        ).status,
        409,
      );
      assert.equal((await db.select().from(schema.tasks)).length, 3);
    });
    test('a task insert failure rolls back the project as well', async () => {
      await db.execute(
        schema.sql`CREATE FUNCTION reject_capture_test() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'test insert failure'; END $$`,
      );
      await db.execute(
        schema.sql`CREATE TRIGGER reject_capture_test BEFORE INSERT ON tasks FOR EACH ROW EXECUTE FUNCTION reject_capture_test()`,
      );
      try {
        assert.equal(
          (await as(app, ALICE)('POST', '/api/projects/capture', bundle()))
            .status,
          500,
        );
        assert.equal((await db.select().from(schema.projects)).length, 0);
        assert.equal((await db.select().from(schema.tasks)).length, 0);
      } finally {
        await db.execute(schema.sql`DROP TRIGGER reject_capture_test ON tasks`);
        await db.execute(schema.sql`DROP FUNCTION reject_capture_test()`);
      }
    });
  },
);
