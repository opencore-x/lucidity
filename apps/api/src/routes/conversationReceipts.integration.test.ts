import { before, test } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB, CAROL } from '../test/harness.js';

let alice: ReturnType<typeof as>;
let bob: ReturnType<typeof as>;
let carol: ReturnType<typeof as>;

before(async () => {
  if (!hasDb) return;
  setTestEnv();
  const { db } = await import('../lib/db.js');
  await resetDatabase(db);
  const { app } = (await import('../app.js')).createApp();
  alice = as(app, ALICE);
  bob = as(app, BOB);
  carol = as(app, CAROL);
});

test('exact receipts leave skipped messages unread and report only to the sender', { skip: !hasDb }, async () => {
  const request = await alice('POST', '/api/connections', { handle: 'bob' });
  assert.equal((await bob('POST', `/api/connections/${request.body.id}/accept`)).status, 200);
  const direct = await alice('POST', '/api/conversations', { handle: 'bob' });
  assert.equal(direct.status, 201);
  const thread = `/api/conversations/${direct.body.id}`;
  const skipped = await alice('POST', `${thread}/messages`, { content: 'An earlier message', id: uuidv7() });
  const shown = await alice('POST', `${thread}/messages`, { content: 'The visible message', id: uuidv7() });
  assert.equal(skipped.status, 201);
  assert.equal(shown.status, 201);
  assert.equal((await bob('POST', `${thread}/read-visible`, { upTo: shown.body.id })).status, 400);
  assert.equal((await carol('POST', `${thread}/read-visible`, { messageIds: [shown.body.id] })).status, 404);
  assert.deepEqual((await bob('POST', `${thread}/read-visible`, { messageIds: [shown.body.id, uuidv7(), shown.body.id] })).body, { read: 1 });
  assert.deepEqual((await bob('POST', `${thread}/read-visible`, { messageIds: [shown.body.id] })).body, { read: 0 });
  assert.equal((await bob('GET', '/api/conversations')).body[0].unreadCount, 1);
  const { body: receipts } = await alice('GET', `${thread}/receipts`);
  assert.equal(receipts.find((r: { messageId: string }) => r.messageId === skipped.body.id).readAt, null);
  const seen = receipts.find((r: { messageId: string }) => r.messageId === shown.body.id);
  assert.equal(seen.recipientName, 'Bob');
  assert.ok(seen.deliveredAt && seen.readAt);
  assert.deepEqual((await bob('GET', `${thread}/receipts`)).body, []);
});
