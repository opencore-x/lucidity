import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { prepareTicket } from '../scripts/desktop-release/prepare-ticket.mjs';
import { credentials } from '../scripts/desktop-release/rehearsal/flow.mjs';

const now = 1_800_000_100.5;
const userId = 'user_Fixture';
const token = claims => 'header.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.signature';
const input = {
  response: { token: token({}), userId, createdAt: 1_800_000_000_123 },
  expectedUserId: userId,
  expiresInSeconds: 600,
};

test('maps the SDK response into the strict runner format and rounds down', () => {
  for (const createdAt of [input.response.createdAt, 1_800_000_000]) {
    const result = prepareTicket({ ...input, response: { ...input.response, createdAt } }, now);
    assert.deepEqual(result, { ticket: input.response.token, userId, issuedAt: 1_800_000_000, expiresAt: 1_800_000_600 });
    assert.equal(credentials({
      EXPECTED_CLERK_USER: userId,
      EXPECTED_ACCOUNT: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      CLERK_TICKET: JSON.stringify(result),
    }, now).expiresAt, result.expiresAt);
  }
});

test('uses an earlier JWT expiry and rejects expired or inconsistent claims', () => {
  const prepare = exp => prepareTicket({ ...input, response: { ...input.response, token: token({ exp }) } }, now);
  assert.equal(prepare(1_800_000_200).expiresAt, 1_800_000_200);
  assert.equal(prepare(1_800_000_601).expiresAt, 1_800_000_600);
  assert.throws(() => prepare(1_800_000_100), /expired/);
  assert.throws(() => prepare(1_800_000_602), /contradicts/);
  assert.throws(() => prepare('1800000600'), /contradicts/);
});

test('rejects mismatched identities, raw REST field names and invalid time windows', () => {
  assert.throws(() => prepareTicket({ ...input, expectedUserId: 'user_Other' }, now), /expected Clerk user/);
  assert.throws(() => prepareTicket({ ...input, response: { token: token({}), user_id: userId, created_at: now } }, now));
  assert.throws(() => prepareTicket({ ...input, response: { ...input.response, token: 'not-a-ticket' } }, now));
  for (const createdAt of [undefined, '1800000000', 1_800_000_100.1, -1, 0, 1_800_000_101, 1_799_999_500, 1_800_000_000_123_456])
    assert.throws(() => prepareTicket({ ...input, response: { ...input.response, createdAt } }, now));
  for (const expiresInSeconds of [undefined, 0, -1, 0.5, '600', 601])
    assert.throws(() => prepareTicket({ ...input, expiresInSeconds }, now));
});

test('stdin converter writes only the runner JSON and suppresses raw input on failure', () => {
  const script = fileURLToPath(new URL('../scripts/desktop-release/prepare-ticket.mjs', import.meta.url));
  const response = { ...input.response, createdAt: Date.now() - 5000 };
  const invoke = stdin => spawnSync(process.execPath, [script], { input: stdin, encoding: 'utf8' });
  const valid = invoke(JSON.stringify({ ...input, response }));
  assert.equal(valid.status, 0);
  assert.equal(valid.stderr, '');
  assert.deepEqual(JSON.parse(valid.stdout), prepareTicket({ ...input, response }));
  for (const stdin of [JSON.stringify({ ...input, response, expiresInSeconds: 601 }),
    JSON.stringify({ ...input, response: { ...response, token: 'header.bad-utf8.signature' } }),
    '{"malformed":"user_Fixture', 'a'.repeat(16 * 1024 + 1)]) {
    const invalid = invoke(stdin);
    assert.equal(invalid.status, 1);
    assert.equal(invalid.stdout, '');
    assert.match(invalid.stderr, /^Ticket preparation failed\.[^\n]+\n$/);
    assert.doesNotMatch(invalid.stderr, /user_Fixture|signature|malformed/);
  }
});
