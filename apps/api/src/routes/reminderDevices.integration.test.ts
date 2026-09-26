import test, { beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('reminder device registration', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, deviceId: string;
  beforeEach(async () => {
    setTestEnv(); process.env.REMINDER_PUSH_ENABLED = 'true';
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB); deviceId = uuidv7();
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, { pushToken: 'ExpoPushToken[synthetic]', appId: 'com.lucidity.app.dev' })).status, 200);
  });
  test('tokens rotate safely; unrelated accounts cannot replace or disable someone else’s installation', async () => {
    const replacement = { pushToken: 'ExpoPushToken[rotated]', appId: 'com.lucidity.app.dev' };
    assert.equal((await bob('PUT', `/api/reminder-devices/${deviceId}`, replacement)).status, 409);
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, replacement)).status, 200);
    await bob('DELETE', `/api/reminder-devices/${deviceId}`);
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    const saved = await db.execute(sql`SELECT push_token, disabled FROM reminder_devices`);
    assert.deepEqual(saved.rows, [{ push_token: replacement.pushToken, disabled: false }]);
  });
  test('late registrations cannot undo sign-out or move the device back to an earlier account', async () => {
    const payload = { pushToken: 'ExpoPushToken[synthetic]', appId: 'com.lucidity.app.dev', revision: 5 };
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, payload)).status, 200);
    await alice('DELETE', `/api/reminder-devices/${deviceId}`, { revision: 6 });
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, payload)).status, 409);
    assert.equal((await bob('PUT', `/api/reminder-devices/${deviceId}`, { ...payload, revision: 7 })).status, 200);
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, { ...payload, revision: 6 })).status, 409);
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    const result = await db.execute(sql`SELECT user_id, registration_revision FROM reminder_devices`);
    assert.deepEqual(result.rows, [{ user_id: BOB.id, registration_revision: '7' }]);
  });
});
