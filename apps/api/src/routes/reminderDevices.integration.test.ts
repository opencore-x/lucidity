import test, { afterEach, beforeEach, describe } from 'node:test';
import assert from 'node:assert/strict';
import { uuidv7 } from 'uuidv7';
import { hasDb, setTestEnv, resetDatabase, as, ALICE, BOB } from '../test/harness.js';

describe('reminder device registration', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let alice: ReturnType<typeof as>, bob: ReturnType<typeof as>, deviceId: string;
  beforeEach(async () => {
    delete process.env.REMINDER_VERIFICATION_USER_ID;
    setTestEnv(); process.env.REMINDER_PUSH_ENABLED = 'true';
    const { createApp } = await import('../app.js'); const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    const app = createApp().app; alice = as(app, ALICE); bob = as(app, BOB); deviceId = uuidv7();
    assert.equal((await alice('PUT', `/api/reminder-devices/${deviceId}`, { pushToken: 'ExpoPushToken[synthetic]', appId: 'com.lucidity.app.dev' })).status, 200);
  });
  afterEach(() => { delete process.env.REMINDER_VERIFICATION_USER_ID; });
  test('disabled sending rejects registration unless the exact verification account is configured', async () => {
    process.env.REMINDER_PUSH_ENABLED = 'false';
    const id = uuidv7();
    const payload = { pushToken: 'ExpoPushToken[release]', appId: 'com.lucidity.app', revision: 1 };
    const rejected = await alice('PUT', `/api/reminder-devices/${id}`, payload);
    assert.equal(rejected.status, 503);
    assert.equal(rejected.body.code, 'REMINDERS_NOT_ENABLED');
    process.env.REMINDER_VERIFICATION_USER_ID = ALICE.id;
    assert.equal((await bob('PUT', `/api/reminder-devices/${id}`, payload)).status, 503);
    assert.equal((await alice('PUT', `/api/reminder-devices/${id}`, { ...payload, appId: 'com.lucidity.app.dev' })).status, 503);
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    assert.deepEqual((await db.execute(sql`SELECT id FROM reminder_devices WHERE id = ${id}`)).rows, []);
  });
  test('release verification saves a disabled token and preserves local fallback until sending is enabled', async () => {
    process.env.REMINDER_PUSH_ENABLED = 'false';
    process.env.REMINDER_VERIFICATION_USER_ID = ALICE.id;
    const id = uuidv7();
    const payload = { pushToken: 'ExpoPushToken[release]', appId: 'com.lucidity.app', revision: 1 };
    const verification = await alice('PUT', `/api/reminder-devices/${id}`, payload);
    assert.equal(verification.status, 503);
    assert.equal(verification.body.code, 'REMINDERS_NOT_ENABLED');
    const { db } = await import('../lib/db.js'); const { sql } = await import('@lucidity/db');
    assert.deepEqual((await db.execute(sql`SELECT user_id, app_id, disabled FROM reminder_devices WHERE id = ${id}`)).rows,
      [{ user_id: ALICE.id, app_id: 'com.lucidity.app', disabled: true }]);
    process.env.REMINDER_PUSH_ENABLED = 'true';
    const enabled = await alice('PUT', `/api/reminder-devices/${id}`, { ...payload, revision: 2 });
    assert.equal(enabled.status, 200);
    assert.equal(enabled.body.delivery, 'server');
    assert.equal((await db.execute(sql`SELECT disabled FROM reminder_devices WHERE id = ${id}`)).rows[0]?.disabled, false);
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
