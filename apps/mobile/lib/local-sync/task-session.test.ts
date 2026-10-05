import test from 'node:test';
import assert from 'node:assert/strict';
import { setTokenGetter } from '../auth/requestSession';
import { createTaskSyncSession } from './task-session';

const alice = '01900000-0000-7000-8000-0000000000a1';
const bob = '01900000-0000-7000-8000-0000000000a2';

test('sync credentials must belong to the local database account', async (t) => {
  const release = setTokenGetter(async () => 'alice-token');
  const session = createTaskSyncSession('https://api.test', alice);
  t.after(() => {
    session.close();
    release();
  });
  let userId = bob;
  t.mock.method(globalThis, 'fetch', async () =>
    Response.json({
      userId,
      endpoint: 'https://sync.test',
      token: 'signed-token',
      expiresAt: '2030-01-01T00:00:00.000Z',
    }),
  );
  await assert.rejects(session.connector.fetchCredentials(), /another account/);
  userId = alice;
  const credentials = await session.connector.fetchCredentials();
  assert.equal(credentials?.endpoint, 'https://sync.test');
  assert.equal(
    credentials?.expiresAt?.toISOString(),
    '2030-01-01T00:00:00.000Z',
  );
});

test('closing a sync session aborts a credential request and prevents another', async (t) => {
  const release = setTokenGetter(async () => 'alice-token');
  const session = createTaskSyncSession('https://api.test', alice);
  t.after(() => {
    session.close();
    release();
  });
  let started!: () => void;
  const ready = new Promise<void>((resolve) => {
    started = resolve;
  });
  let calls = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: unknown, request?: RequestInit) => {
      calls++;
      return new Promise<Response>((_resolve, reject) => {
        request?.signal?.addEventListener('abort', () =>
          reject(new Error('cancelled')),
        );
        started();
      });
    },
  );
  const pending = session.connector.fetchCredentials();
  await ready;
  session.close();
  await assert.rejects(pending, /cancelled/);
  await assert.rejects(session.connector.fetchCredentials(), /closed/);
  assert.equal(calls, 1);
});
