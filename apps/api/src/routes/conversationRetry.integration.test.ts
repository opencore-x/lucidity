import { before, describe, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

describe('message retry ownership', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>;
  let bob: ReturnType<typeof as>;
  let ab: string;
  let ac: string;
  before(async () => {
    setTestEnv();
    const { createApp } = await import('../app.js');
    const { db } = await import('../lib/db.js');
    await resetDatabase(db);
    const { app } = createApp();
    alice = as(app, ALICE); bob = as(app, BOB);
    for (const other of [BOB, CAROL]) {
      const request = await alice('POST', '/api/connections', { handle: other.handle });
      await as(app, other)('POST', `/api/connections/${request.body.id}/accept`);
    }
    ab = (await alice('POST', '/api/conversations', { handle: BOB.handle })).body.id;
    ac = (await alice('POST', '/api/conversations', { handle: CAROL.handle })).body.id;
  });
  test('only the original sender, conversation and payload can replay an ID', async () => {
    const id = uuidv7();
    assert.equal((await alice('POST', `/api/conversations/${ac}/messages`, { id, content: 'private with Carol' })).status, 201);
    const collision = await bob('POST', `/api/conversations/${ab}/messages`, { id, content: 'guess' });
    assert.equal(collision.status, 409);
    assert.equal(JSON.stringify(collision.body).includes('private with Carol'), false);
    assert.equal((await alice('POST', `/api/conversations/${ab}/messages`, { id, content: 'private with Carol' })).status, 409);
    assert.equal((await alice('POST', `/api/conversations/${ac}/messages`, { id, content: 'changed' })).status, 409);
    assert.equal((await alice('POST', `/api/conversations/${ac}/messages`, { id, content: 'private with Carol' })).status, 200);
    assert.equal((await alice('GET', `/api/conversations/${ac}/messages`)).body.length, 1);
  });
  test('malformed client IDs are rejected without a database error', async () => {
    assert.equal((await alice('POST', `/api/conversations/${ab}/messages`, { id: 'not-a-uuid', content: 'hello' })).status, 400);
  });
});
