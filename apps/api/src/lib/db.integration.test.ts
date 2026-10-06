import assert from 'node:assert/strict';
import test, { beforeEach, describe } from 'node:test';
import { hasDb, setTestEnv, resetDatabase, ALICE, BOB } from '../test/harness.js';

describe('request database transactions', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  beforeEach(async () => {
    setTestEnv();
    const { db } = await import('./db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
  });

  test('domain helpers join the transaction and task history rolls back with its mutation', async () => {
    const { db, withDatabaseTransaction, inDatabaseTransaction } = await import('./db.js');
    const { withTaskActor } = await import('./taskActivity.js');
    const { sql, tasks } = await import('@lucidity/db');
    const { uuidv7 } = await import('uuidv7');
    const id = uuidv7();
    await assert.rejects(withDatabaseTransaction(async () => {
      assert.equal(inDatabaseTransaction(), true);
      await withTaskActor({ userId: ALICE.id, kind: 'human' }, database => database.insert(tasks)
        .values({ id, userId: ALICE.id, title: 'Rolled back' }));
      const history = await db.execute(sql`SELECT count(*) FROM task_events WHERE task_id = ${id}`);
      assert.equal(Number(history.rows[0]?.count), 1);
      throw new Error('interrupted before receipt');
    }), /interrupted before receipt/);
    assert.equal(inDatabaseTransaction(), false);
    for (const table of ['tasks', 'task_events']) {
      const rows = await db.execute(`SELECT count(*) FROM ${table}`);
      assert.equal(Number(rows.rows[0]?.count), 0);
    }
  });

  test('overlapping requests never use another request’s transaction or actor', async () => {
    const { db, withDatabaseTransaction, inDatabaseTransaction } = await import('./db.js');
    const { withTaskActor } = await import('./taskActivity.js');
    const { sql, tasks } = await import('@lucidity/db');
    const { uuidv7 } = await import('uuidv7');
    let release!: () => void;
    let entered!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    const ready = new Promise<void>(resolve => { entered = resolve; });
    const aliceId = uuidv7(), bobId = uuidv7();
    const rolledBack = assert.rejects(withDatabaseTransaction(async () => {
      await withTaskActor({ userId: ALICE.id, kind: 'human' }, database => database.insert(tasks)
        .values({ id: aliceId, userId: ALICE.id, title: 'Alice' }));
      entered();
      await gate;
      throw new Error('rollback Alice only');
    }), /rollback Alice only/);
    await ready;
    assert.equal(inDatabaseTransaction(), false);
    try {
      await withDatabaseTransaction(async () => {
        await withTaskActor({ userId: BOB.id, kind: 'human' }, database => database.insert(tasks)
          .values({ id: bobId, userId: BOB.id, title: 'Bob' }));
      });
    } finally { release(); }
    await rolledBack;
    const rows = await db.execute(sql`SELECT id, user_id FROM tasks`);
    assert.deepEqual(rows.rows, [{ id: bobId, user_id: BOB.id }]);
    const events = await db.execute(sql`SELECT actor_id FROM task_events WHERE task_id = ${bobId}`);
    assert.equal(events.rows[0]?.actor_id, BOB.id);
  });
});
