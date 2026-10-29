import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { beforeEach, describe, test } from 'node:test';
import { ALICE, BOB, hasDb, resetDatabase, setTestEnv } from '../test/harness.js';
import type { Enrollment } from './store.js';

describe('Live Activity credentials', { skip: !hasDb && 'set TEST_DATABASE_URL' }, () => {
  let store: typeof import('./store.js').activityStore;
  let hash: typeof import('./store.js').capabilityHash;
  const entry = (overrides: Partial<Enrollment> = {}): Enrollment => ({
    id: randomUUID(), userId: ALICE.id, clerkUserId: 'clerk-alice', sessionId: 'session-alice',
    computerId: 'mac-alice', appId: 'com.lucidity.app', environment: 'sandbox',
    keyHash: hash(randomUUID()), expiresAt: new Date(Date.now() + 3600_000), ...overrides,
  });

  beforeEach(async () => {
    setTestEnv();
    const { db } = await import('../lib/db.js');
    await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
    ({ activityStore: store, capabilityHash: hash } = await import('./store.js'));
  });

  test('retry is idempotent only for the original account, session, computer and app', async () => {
    const original = entry();
    assert.equal(await store.register(original), true);
    assert.equal(await store.register(original), true);
    for (const changed of [
      { userId: BOB.id }, { clerkUserId: 'clerk-bob' }, { sessionId: 'other-session' },
      { computerId: 'other-mac' }, { appId: 'com.lucidity.app.dev' },
      { environment: 'production' }, { keyHash: hash('other-secret') },
    ]) assert.equal(await store.register({ ...original, ...changed }), false);
    assert.equal((await store.list(ALICE.id, original.computerId)).length, 1);
    assert.equal((await store.list(BOB.id, original.computerId)).length, 0);
  });

  test('concurrent enrollments cannot exceed eight active registrations per account', async () => {
    const registrations = Array.from({ length: 16 }, () => entry());
    const results = await Promise.all(registrations.map(value => store.register(value)));
    assert.equal(results.filter(Boolean).length, 8);
    assert.equal((await store.list(ALICE.id, 'mac-alice')).length, 8);
    assert.equal(await store.register(registrations[results.indexOf(true)]!), true);
    assert.equal(await store.register(entry({ userId: BOB.id, clerkUserId: 'clerk-bob' })), true);
  });

  test('late rotation and expiry responses cannot overwrite a newer token', async () => {
    const original = entry();
    await store.register(original);
    const first = 'a'.repeat(64), second = 'b'.repeat(64);
    await store.token(original.keyHash, first, 2);
    await store.token(original.keyHash, second, 1);
    assert.equal((await store.find(original.keyHash))?.pushToken, first);
    await store.token(original.keyHash, second, 3);
    await store.expire(original.id, first);
    assert.equal((await store.find(original.keyHash))?.disabled, false);
    assert.equal((await store.find(original.keyHash))?.pushToken, second);
    await store.expire(original.id, second);
    assert.equal((await store.find(original.keyHash))?.disabled, true);
    assert.equal((await store.find(original.keyHash))?.pushToken, null);
  });

  test('revoked and expired credentials cannot receive tokens or be re-enrolled', async () => {
    const original = entry();
    await store.register(original);
    await store.token(original.keyHash, 'a'.repeat(64), 1);
    await store.revoke(original.keyHash);
    assert.equal(await store.token(original.keyHash, 'b'.repeat(64), 2), undefined);
    assert.equal(await store.register(original), false);
    assert.equal((await store.find(original.keyHash))?.pushToken, null);
    const expired = entry({ expiresAt: new Date(Date.now() - 1000) });
    await store.register(expired);
    assert.equal(await store.token(expired.keyHash, 'c'.repeat(64), 1), undefined);
    assert.equal(await store.register(expired), false);
    assert.equal((await store.list(ALICE.id, 'mac-alice')).length, 0);
  });
});
