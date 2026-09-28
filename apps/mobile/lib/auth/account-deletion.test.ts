import test from 'node:test';
import assert from 'node:assert/strict';
import {
  accountCacheFile,
  accountWritesBlocked,
  blockDeletedAccountWrites,
  deletionRecovery,
  finishAccountDeletion,
  matchesDeletionConfirmation,
  scopeBelongsToAccount,
} from './account-deletion';
import {
  beginAccountVerification,
  verifyAccountStep,
} from './account-reverification';

test('delayed writes cannot restore deleted account drafts while another account can still save', () => {
  const account = {
    clerkId: 'user_deleted',
    userId: '01900000-0000-7000-8000-0000000000ff',
  };
  blockDeletedAccountWrites(account);
  assert.equal(
    accountWritesBlocked(JSON.stringify(['api', account.clerkId, 'date'])),
    true,
  );
  assert.equal(accountWritesBlocked(`api:${account.userId}`), true);
  assert.equal(accountWritesBlocked('api:user_deleted_new'), false);
});

test('a lost response is reconciled without assuming that a server error or expired session means deletion succeeded', () => {
  assert.equal(deletionRecovery(202), 'accepted');
  assert.equal(deletionRecovery(200), 'not-accepted');
  assert.equal(deletionRecovery(401), 'sign-in-required');
  assert.equal(deletionRecovery(403), 'sign-in-required');
  for (const status of [404, 429, 500, 503])
    assert.equal(deletionRecovery(status), 'retry');
});

test('confirmation requires the complete current email, never a generic yes or stale prefix', () => {
  const email = 'alice@example.test';
  for (const input of [
    '',
    'yes',
    'DELETE',
    'alice',
    email + ' ',
    email.toUpperCase(),
    'bob@example.test',
  ]) {
    assert.equal(matchesDeletionConfirmation(email, input), false);
  }
  assert.equal(matchesDeletionConfirmation(undefined, ''), false);
  assert.equal(matchesDeletionConfirmation(email, email), true);
});

test('cleanup includes both identity scopes but preserves another account and the personal vault', () => {
  const account = {
    clerkId: 'user_alice',
    userId: '01900000-0000-7000-8000-0000000000a1',
  };
  for (const scope of [
    account.clerkId,
    JSON.stringify(['api', account.clerkId]),
    JSON.stringify(['api', account.userId, 'date']),
    `api:${account.clerkId}:connection`,
  ])
    assert.equal(scopeBelongsToAccount(scope, account), true);
  for (const scope of [
    'user_alice2',
    JSON.stringify(['api', 'user_bob']),
    'api:user_alice2:connection',
  ])
    assert.equal(scopeBelongsToAccount(scope, account), false);
  assert.equal(
    accountCacheFile(
      `computer-${encodeURIComponent(account.clerkId)}.json`,
      account,
    ),
    true,
  );
  assert.equal(
    accountCacheFile(
      `github-contributions-${encodeURIComponent(`api:${account.clerkId}:github`)}.json.tmp`,
      account,
    ),
    true,
  );
  assert.equal(accountCacheFile('computer-user_bob.json', account), false);
  assert.equal(accountCacheFile('Lucidity', account), false);
  assert.equal(accountCacheFile('Journal', account), false);
});

test('a failed cleanup or sign-out keeps the durable marker so restart can retry', async () => {
  const events: string[] = [];
  let fail = 'clear';
  const steps = {
    persist: async () => {
      events.push('persist');
    },
    clearLocal: async () => {
      events.push('clear');
      if (fail === 'clear') throw new Error('storage unavailable');
    },
    signOut: async () => {
      events.push('signOut');
      if (fail === 'signOut') throw new Error('offline');
    },
    forget: async () => {
      events.push('forget');
    },
  };
  await assert.rejects(finishAccountDeletion(steps));
  assert.deepEqual(events, ['persist', 'clear']);
  events.length = 0;
  fail = 'signOut';
  await assert.rejects(finishAccountDeletion(steps));
  assert.deepEqual(events, ['persist', 'clear', 'signOut']);
  events.length = 0;
  fail = '';
  await finishAccountDeletion(steps);
  assert.deepEqual(events, ['persist', 'clear', 'signOut', 'forget']);
});

test('email and social accounts can verify by email; MFA uses the second factor and refreshes the token', async () => {
  const calls: unknown[] = [];
  let second = false;
  const session = {
    async startVerification(value: unknown) {
      calls.push(value);
      return second
        ? {
            status: 'needs_second_factor',
            supportedSecondFactors: [{ strategy: 'totp' }],
          }
        : {
            status: 'needs_first_factor',
            supportedFirstFactors: [
              {
                strategy: 'email_code',
                emailAddressId: 'email_1',
                safeIdentifier: 'a***@example.test',
              },
            ],
          };
    },
    async prepareFirstFactorVerification(value: unknown) {
      calls.push(value);
    },
    async attemptFirstFactorVerification(value: unknown) {
      calls.push(value);
      return { status: 'complete' };
    },
    async attemptSecondFactorVerification(value: unknown) {
      calls.push(value);
      return { status: 'complete' };
    },
    async getToken(value: unknown) {
      calls.push(value);
      return 'fresh-token';
    },
  } as unknown as Parameters<typeof beginAccountVerification>[0];
  const first = await beginAccountVerification(session);
  assert.equal(first?.strategy, 'email_code');
  assert.equal(await verifyAccountStep(session, first!, '123456'), null);
  assert.deepEqual(calls.at(-1), { skipCache: true });
  second = true;
  const mfa = await beginAccountVerification(session);
  assert.equal(mfa?.strategy, 'totp');
  assert.equal(await verifyAccountStep(session, mfa!, '654321'), null);
  assert.deepEqual(calls.at(-2), { strategy: 'totp', code: '654321' });
});
