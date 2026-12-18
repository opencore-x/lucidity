import test from 'node:test';
import assert from 'node:assert/strict';
import { AccountUsageQuerySchema, AccountUsageResultSchema } from './accountUsage.js';
import { passiveRoomRequest } from './deviceInteraction.js';

test('usage is passive and accepts no directory, session or credentials', () => {
  assert.ok(passiveRoomRequest({ kind: 'account-usage' }));
  const query = { repoId: 'app', provider: 'codex' };
  assert.ok(AccountUsageQuerySchema.safeParse(query).success);
  for (const field of ['directory', 'sessionId', 'token', 'routing'])
    assert.equal(AccountUsageQuerySchema.safeParse({ ...query, [field]: 'private' }).success, false);
});

test('a required account cannot carry other profiles or signed-out readings', () => {
  const key = { provider: 'codex', id: 'current' };
  const active = { ...key, label: 'Work', isDefault: false };
  const result = { active, others: [], required: true, reading: { ...key, state: 'signed-out' } };
  assert.ok(AccountUsageResultSchema.safeParse(result).success);
  assert.ok(AccountUsageResultSchema.safeParse({ ...result, ownershipConflict: true }).success);
  assert.equal(AccountUsageResultSchema.safeParse({ ...result, required: false, ownershipConflict: true }).success, false);
  assert.equal(AccountUsageResultSchema.safeParse({ ...result, others: [active] }).success, false);
  assert.equal(AccountUsageResultSchema.safeParse({ ...result, reading: { ...result.reading, data: {} } }).success, false);
});
