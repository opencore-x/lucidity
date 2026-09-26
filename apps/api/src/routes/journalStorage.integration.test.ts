import { before, beforeEach, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  ALICE,
  BOB,
  as,
  hasDb,
  setTestEnv,
  resetDatabase,
  TEST_DATABASE_URL,
} from '../test/harness.js';
import {
  JournalVault,
  migrateJournal,
  type JournalMigrationApi,
} from '@lucidity/shared';

describe(
  'private Journal migration on real PostgreSQL',
  { skip: !hasDb && 'set TEST_DATABASE_URL' },
  () => {
    let db: (typeof import('../lib/db.js'))['db'];
    let schema: typeof import('@lucidity/db');
    let app: Hono;
    before(async () => {
      setTestEnv();
      process.env.PRIVATE_JOURNAL_MIGRATION_ENABLED = '1';
      db = (await import('../lib/db.js')).db;
      schema = await import('@lucidity/db');
      app = new Hono();
      app.use('*', async (c, next) => {
        c.set('clerkAuth', (() => null) as unknown as typeof c.var.clerkAuth);
        await next();
      });
      app.route('/api/journal', (await import('./journal.js')).default);
      app.route('/api/proposals', (await import('./proposals.js')).default);
    });
    beforeEach(() =>
      resetDatabase(
        db as unknown as { execute: (q: string) => Promise<unknown> },
      ),
    );
    const seed = async (count = 1) => {
      const dayId = uuidv7();
      await db.insert(schema.journalDays).values({
        id: dayId,
        userId: ALICE.id,
        localDate: '2026-09-18',
        timeZone: 'Asia/Tokyo',
      });
      const segments = Array.from({ length: count }, () => ({
        id: uuidv7(),
        dayId,
        userId: ALICE.id,
        capturedAt: new Date('2026-09-18T09:00:00Z'),
        transcript: 'Synthetic private journal sentinel',
        source: 'typed' as const,
      }));
      await db.insert(schema.journalSegments).values(segments);
      return segments;
    };
    test('freeze is retryable, blocks old writes at the database, and isolates exports', async () => {
      const [segment] = await seed();
      const alice = as(app, ALICE),
        bob = as(app, BOB);
      const first = await alice('POST', '/api/journal/storage/begin');
      assert.equal(first.status, 200);
      assert.equal(first.body.mode, 'migrating');
      assert.equal(
        (await alice('POST', '/api/journal/storage/begin')).body.migrationId,
        first.body.migrationId,
      );
      assert.equal((await alice('GET', '/api/journal/days')).status, 426);
      await assert.rejects(
        db
          .update(schema.journalSegments)
          .set({ transcript: 'late writer' })
          .where(schema.eq(schema.journalSegments.id, segment!.id)),
      );
      await assert.rejects(
        db
          .delete(schema.journalSegments)
          .where(schema.eq(schema.journalSegments.id, segment!.id)),
      );
      assert.equal(
        (
          await bob(
            'GET',
            `/api/journal/storage/export?entity=segments&migrationId=${first.body.migrationId}`,
          )
        ).status,
        409,
      );
      const exported = await alice(
        'GET',
        `/api/journal/storage/export?entity=segments&migrationId=${first.body.migrationId}`,
      );
      assert.equal(
        exported.body.items[0].transcript,
        'Synthetic private journal sentinel',
      );
    });
    test('retained private originals permit public task and account deletion without reopening hosted writes', async () => {
      const [segment] = await seed();
      const taskId = uuidv7(),
        observationId = uuidv7();
      await db
        .insert(schema.tasks)
        .values({
          id: taskId,
          userId: ALICE.id,
          title: 'Synthetic linked task',
        });
      await db
        .insert(schema.journalObservations)
        .values({
          id: observationId,
          userId: ALICE.id,
          segmentId: segment!.id,
          kind: 'commitment',
          label: 'Synthetic commitment',
          confidence: 0.9,
          startOffset: 0,
          endOffset: 9,
          taskId,
        });
      const request = as(app, ALICE);
      await request('POST', '/api/journal/storage/begin');
      await assert.rejects(
        db.delete(schema.tasks).where(schema.eq(schema.tasks.id, taskId)),
        'The export snapshot remains frozen during migration',
      );
      await db
        .update(schema.journalStorageState)
        .set({ mode: 'private', vaultReceipt: 'a'.repeat(64) })
        .where(schema.eq(schema.journalStorageState.userId, ALICE.id));
      await db.delete(schema.tasks).where(schema.eq(schema.tasks.id, taskId));
      assert.equal(
        (await db.select().from(schema.journalObservations))[0]!.taskId,
        null,
      );
      await assert.rejects(
        db
          .update(schema.journalObservations)
          .set({ label: 'old hosted writer' })
          .where(schema.eq(schema.journalObservations.id, observationId)),
      );
      await db
        .delete(schema.apiKeys)
        .where(schema.eq(schema.apiKeys.userId, ALICE.id));
      await db.delete(schema.users).where(schema.eq(schema.users.id, ALICE.id));
      assert.equal((await db.select().from(schema.journalSegments)).length, 0);
      assert.equal(
        (await db.select().from(schema.journalStorageState)).length,
        0,
      );
    });
    test('real paginated API export verifies into files before cutover; hosted originals remain', async () => {
      await seed(101);
      const request = as(app, ALICE);
      const apiCall = async (method: string, path: string, body?: unknown) => {
        const response = await request(
          method,
          '/api/journal/storage' + path,
          body,
        );
        assert.equal(response.status, 200, JSON.stringify(response.body));
        return response.body;
      };
      const api: JournalMigrationApi = {
        begin: () => apiCall('POST', '/begin'),
        page: (entity, migrationId, after) =>
          apiCall(
            'GET',
            '/export?' +
              new URLSearchParams({
                entity,
                migrationId,
                ...(after ? { after } : {}),
              }),
          ),
        manifest: () => apiCall('GET', '/manifest'),
        complete: (receipt) => apiCall('POST', '/complete', receipt),
      };
      const files = new Map<string, string>();
      const hash = async (text: string) =>
        createHash('sha256').update(text).digest('hex');
      const vault = new JournalVault(ALICE.id, {
        uuid: uuidv7,
        hash,
        scope: async () => 'synthetic-apple',
        list: async () =>
          [...files].map(([path, fingerprint]) => ({ path, fingerprint })),
        read: async (path) => {
          if (!files.has(path)) throw Error('missing');
          return files.get(path)!;
        },
        create: async (path, text) => {
          if (files.has(path)) throw Error('exists');
          files.set(path, text);
        },
        remove: async (path, expected) => {
          assert.equal(files.get(path), expected);
          files.delete(path);
        },
      });
      const migrated = await migrateJournal(api, vault, hash);
      assert.equal(migrated.mode, 'private');
      assert.equal(vault.segments().length, 101);
      assert.equal(
        (await db.select().from(schema.journalSegments)).length,
        101,
      );
      assert.equal(
        (await migrateJournal(api, vault, hash)).vaultReceipt,
        migrated.vaultReceipt,
      );
      assert.equal(
        (await request('POST', '/api/journal/segments', {})).status,
        426,
      );
      const receipt = {
        migrationId: migrated.migrationId,
        vaultDigest: migrated.vaultReceipt,
      };
      assert.equal(
        (
          await request(
            'POST',
            '/api/journal/storage/remove-originals',
            receipt,
          )
        ).status,
        400,
      );
      assert.equal(
        (
          await request('POST', '/api/journal/storage/remove-originals', {
            ...receipt,
            confirmed: true,
            vaultDigest: 'b'.repeat(64),
          })
        ).status,
        409,
      );
      assert.equal(
        (await db.select().from(schema.journalSegments)).length,
        101,
      );
      const removed = await request(
        'POST',
        '/api/journal/storage/remove-originals',
        { ...receipt, confirmed: true },
      );
      assert.equal(removed.status, 200);
      assert.ok(removed.body.hostedPurgedAt);
      assert.equal((await db.select().from(schema.journalSegments)).length, 0);
      assert.equal(vault.segments().length, 101);
      assert.equal(
        (
          await request('POST', '/api/journal/storage/remove-originals', {
            ...receipt,
            confirmed: true,
          })
        ).status,
        200,
      );
      assert.equal((await migrateJournal(api, vault, hash)).mode, 'private');
    });
    test('private task publication is idempotent under concurrency, rejects changed fields, and preserves public edits', async () => {
      await db
        .insert(schema.journalStorageState)
        .values({ userId: ALICE.id, mode: 'private', migrationId: uuidv7() });
      const request = as(app, ALICE),
        proposalId = uuidv7();
      const body = { proposalId, task: { title: 'Synthetic approved task' } };
      const results = await Promise.all(
        Array.from({ length: 4 }, () =>
          request('POST', '/api/journal/storage/publish-task', body),
        ),
      );
      for (const result of results)
        assert.equal(result.status, 200, JSON.stringify(result.body));
      assert.equal((await db.select().from(schema.tasks)).length, 1);
      assert.equal(
        (await db.select().from(schema.journalTaskReceipts)).length,
        1,
      );
      await db
        .update(schema.tasks)
        .set({ title: 'Edited later in Tasks' })
        .where(schema.eq(schema.tasks.id, proposalId));
      assert.equal(
        (await request('POST', '/api/journal/storage/publish-task', body))
          .status,
        200,
      );
      assert.equal(
        (
          await request('POST', '/api/journal/storage/publish-task', {
            ...body,
            task: { title: 'Conflicting second edit' },
          })
        ).status,
        409,
      );
      assert.equal(
        (await db.select().from(schema.tasks))[0]!.title,
        'Edited later in Tasks',
      );
    });
    test('an in-flight legacy write completes before freeze; later writes cannot enter the snapshot', async () => {
      const [segment] = await seed();
      const require = createRequire(
        new URL('../../../../packages/db/package.json', import.meta.url),
      );
      const client = new (require('pg').Client)({
        connectionString: TEST_DATABASE_URL,
      });
      await client.connect();
      try {
        await client.query('BEGIN');
        await client.query(
          'UPDATE journal_segments SET transcript=$1 WHERE id=$2',
          ['Synthetic last write before freeze', segment!.id],
        );
        let completed = false;
        const freeze = as(app, ALICE)(
          'POST',
          '/api/journal/storage/begin',
        ).then((result) => {
          completed = true;
          return result;
        });
        await new Promise((resolve) => setTimeout(resolve, 30));
        assert.equal(completed, false);
        await client.query('COMMIT');
        assert.equal((await freeze).status, 200);
        await assert.rejects(
          client.query(
            'UPDATE journal_segments SET transcript=$1 WHERE id=$2',
            ['Synthetic forbidden late write', segment!.id],
          ),
        );
        assert.equal(
          (await db.select().from(schema.journalSegments))[0]!.transcript,
          'Synthetic last write before freeze',
        );
      } finally {
        await client.query('ROLLBACK').catch(() => {});
        await client.end();
      }
    });
    test('hosted Journal acceptance records the created task as its result', async () => {
      const [segment] = await seed();
      const observationId = uuidv7();
      await db.insert(schema.journalObservations).values({
        id: observationId, segmentId: segment!.id, userId: ALICE.id,
        kind: 'commitment', label: 'Synthetic commitment', confidence: 0.9,
        startOffset: 0, endOffset: 9,
      });
      const request = as(app, ALICE);
      const proposal = await request('POST', '/api/proposals', {
        kind: 'task', summary: 'Synthetic commitment', confidence: 0.9,
        payload: { title: 'Synthetic approved action' }, observationId, source: 'extractor-test',
      });
      assert.equal(proposal.status, 201);
      const accepted = await request('POST', `/api/proposals/${proposal.body.id}/accept`, {});
      assert.equal(accepted.status, 200, JSON.stringify(accepted.body));
      const [saved] = await db.select().from(schema.proposals);
      const [task] = await db.select().from(schema.tasks);
      assert.equal(saved!.status, 'accepted');
      assert.equal(saved!.resultId, task!.id);
      assert.equal(task!.title, 'Synthetic approved action');
      assert.equal((await request('POST', `/api/proposals/${proposal.body.id}/accept`, {})).status, 409);
    });
    test('hosted Journal acceptance is atomic and cannot race a freeze into an unrecorded task', async () => {
      const [segment] = await seed();
      const observationId = uuidv7();
      await db.insert(schema.journalObservations).values({
        id: observationId,
        segmentId: segment!.id,
        userId: ALICE.id,
        kind: 'commitment',
        label: 'Synthetic commitment',
        confidence: 0.9,
        startOffset: 0,
        endOffset: 9,
      });
      const request = as(app, ALICE);
      const proposal = await request('POST', '/api/proposals', {
        kind: 'task',
        summary: 'Synthetic commitment',
        confidence: 0.9,
        payload: { title: 'Synthetic approved action' },
        observationId,
        source: 'extractor-test',
      });
      assert.equal(proposal.status, 201);
      const outcomes = await Promise.all([
        request('POST', `/api/proposals/${proposal.body.id}/accept`, {}),
        request('POST', `/api/proposals/${proposal.body.id}/accept`, {}),
        request('POST', '/api/journal/storage/begin'),
      ]);
      assert.ok(
        outcomes.every((r) => [200, 409, 426].includes(r.status)),
        JSON.stringify(outcomes),
      );
      const [saved] = await db.select().from(schema.proposals);
      const tasks = await db.select().from(schema.tasks);
      assert.equal(tasks.length, saved!.status === 'accepted' ? 1 : 0);
      if (tasks.length) assert.equal(saved!.resultId, tasks[0]!.id);
      assert.equal((await request('GET', '/api/proposals')).body.length, 0);
      assert.equal(
        (await request('POST', `/api/proposals/${proposal.body.id}/accept`, {}))
          .status,
        426,
      );
    });
  },
);
