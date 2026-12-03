import assert from 'node:assert/strict';
import { test } from 'node:test';
import { hasDb, resetDatabase, setTestEnv } from '../test/harness.js';

test('public preview signup persists once and merges device choices across retries', { skip: !hasDb && 'set TEST_DATABASE_URL' }, async () => {
  setTestEnv();
  const { db } = await import('../lib/db.js');
  const { earlyPreviewRequests } = await import('@lucidity/db');
  await resetDatabase(db as unknown as { execute: (query: string) => Promise<unknown> });
  await db.delete(earlyPreviewRequests);
  const { app } = (await import('../app.js')).createApp();
  const send = (platforms: string[], willingToTest?: boolean) => app.request('https://lucidity.build/early-preview', {
    method: 'POST', headers: { Origin: 'https://lucidity.build', 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: ' Preview@Example.com ', platforms, consent: true, willingToTest }),
  });
  assert.equal((await send(['iOS'], true)).status, 200);
  assert.equal((await send(['Android', 'watchOS'])).status, 200);
  const rows = await db.select().from(earlyPreviewRequests);
  assert.equal(rows.length, 1);
  assert.equal(rows[0]!.email, 'preview@example.com');
  assert.deepEqual(rows[0]!.platforms, ['Android', 'iOS', 'watchOS']);
  assert.equal(rows[0]!.consentVersion, 'preview-invitations-2026-12-03');
  assert.equal(rows[0]!.willingToTest, true);
  assert.ok(rows[0]!.createdAt instanceof Date);
  assert.equal((await send(['iOS'], false)).status, 200);
  assert.equal((await db.select().from(earlyPreviewRequests))[0]!.willingToTest, false);
  assert.equal((await app.request('https://lucidity.build/early-preview')).status, 404);
  await db.delete(earlyPreviewRequests);
});
