import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { ALICE, BOB, as, hasDb, setTestEnv, resetDatabase } from '../test/harness.js';
import { isAppError } from '../lib/errors.js';

describe(
  'private-only Journal on real PostgreSQL',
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
      app.onError((error, c) =>
        isAppError(error)
          ? c.json({ error: error.message, code: error.code }, error.statusCode)
          : c.json({ error: 'unexpected' }, 500)
      );
      app.use('*', async (c, next) => {
        c.set('clerkAuth', (() => null) as unknown as typeof c.var.clerkAuth);
        await next();
      });
      app.route('/api/journal', (await import('./journal.js')).default);
      app.route('/api/proposals', (await import('./proposals.js')).default);
    });
    beforeEach(() => resetDatabase(db as unknown as { execute: (q: string) => Promise<unknown> }));

    test('hosted content and migration endpoints are retired for every account', async () => {
      for (const user of [ALICE, BOB]) {
        const request = as(app, user);
        for (const [method, path] of [
          ['GET', '/days'],
          ['GET', '/search?q=private'],
          ['POST', '/segments'],
          ['PATCH', '/segments/' + uuidv7()],
          ['DELETE', '/segments/' + uuidv7()],
          ['GET', '/storage'],
          ['POST', '/storage/begin'],
          ['GET', '/storage/export'],
          ['GET', '/storage/manifest'],
          ['POST', '/storage/complete'],
          ['POST', '/storage/remove-originals'],
        ]) {
          const response = await request(
            method!,
            '/api/journal' + path,
            method === 'GET' ? undefined : {}
          );
          assert.equal(response.status, 410, path);
          assert.equal(response.body.code, 'JOURNAL_PERSONAL_VAULT');
        }
      }
      assert.equal((await db.select().from(schema.journalDays)).length, 0);
      assert.equal((await db.select().from(schema.journalStorageState)).length, 0);
    });

    test('retired hosted history is not exposed or deleted and cannot produce new hosted suggestions', async () => {
      const dayId = uuidv7(),
        segmentId = uuidv7();
      await db
        .insert(schema.journalDays)
        .values({ id: dayId, userId: ALICE.id, localDate: '2026-11-22' });
      await db
        .insert(schema.journalSegments)
        .values({
          id: segmentId,
          dayId,
          userId: ALICE.id,
          capturedAt: new Date(),
          transcript: 'Synthetic private sentinel',
          source: 'typed',
        });
      const proposalId = uuidv7();
      await db
        .insert(schema.proposals)
        .values({
          id: proposalId,
          userId: ALICE.id,
          kind: 'task',
          source: 'extractor-test',
          summary: 'Private suggestion',
          confidence: 0.9,
          payload: { title: 'Private task' },
        });
      const alice = as(app, ALICE);
      assert.equal((await alice('GET', '/api/journal/days')).status, 410);
      const pending = await alice('GET', '/api/proposals');
      assert.equal(JSON.stringify(pending.body).includes('Private suggestion'), false);
      assert.equal(
        (await alice('POST', '/api/proposals/' + proposalId + '/accept', {})).status,
        426
      );
      assert.equal(
        (
          await alice('POST', '/api/proposals', {
            source: 'extractor-new',
            observationId: segmentId,
          })
        ).status,
        426
      );
      assert.equal(
        (await db.select().from(schema.journalSegments))[0]!.transcript,
        'Synthetic private sentinel'
      );
    });

    test('explicit private task publication works without migration, is idempotent and checks project access', async () => {
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const proposalId = uuidv7();
      const body = { proposalId, task: { title: 'Chosen task' } };
      const first = await alice('POST', '/api/journal/storage/publish-task', body);
      assert.equal(first.status, 200);
      assert.equal(
        (await alice('POST', '/api/journal/storage/publish-task', body)).body.id,
        first.body.id
      );
      assert.equal(
        (
          await alice('POST', '/api/journal/storage/publish-task', {
            ...body,
            task: { title: 'Changed' },
          })
        ).status,
        409
      );
      assert.equal((await bob('POST', '/api/journal/storage/publish-task', body)).status, 409);
      const projectId = uuidv7();
      await db
        .insert(schema.projects)
        .values({ id: projectId, userId: ALICE.id, name: 'Private project' });
      const denied = await bob('POST', '/api/journal/storage/publish-task', {
        proposalId: uuidv7(),
        task: { title: 'No access', projectId },
      });
      assert.ok([403, 404].includes(denied.status));
      assert.equal((await db.select().from(schema.tasks)).length, 1);
      assert.equal((await db.select().from(schema.journalSegments)).length, 0);
    });
  }
);
