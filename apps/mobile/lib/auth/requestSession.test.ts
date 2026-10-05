import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AuthSessionChangedError,
  captureSessionFetch,
  sessionFetch,
  setTokenGetter,
} from './requestSession';

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((r) => {
    resolve = r;
  });
  return { promise, resolve };
}

test('switching accounts while acquiring a token prevents the old request from being sent', async (t) => {
  const token = deferred<string>();
  const fetchMock = t.mock.method(globalThis, 'fetch');
  const releaseOld = setTokenGetter(() => token.promise);
  const request = sessionFetch('https://example.test/api/organizations');
  const rejected = assert.rejects(request, AuthSessionChangedError);
  const releaseNew = setTokenGetter(async () => 'new-token');
  t.after(releaseOld);
  t.after(releaseNew);
  token.resolve('old-token');
  await rejected;
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('a response arriving after an account change cannot populate the new account', async (t) => {
  const response = deferred<Response>();
  const started = deferred<void>();
  t.mock.method(globalThis, 'fetch', async () => {
    started.resolve();
    return response.promise;
  });
  const releaseOld = setTokenGetter(async () => 'old-token');
  const request = sessionFetch('https://example.test/api/organizations');
  const rejected = assert.rejects(request, AuthSessionChangedError);
  await started.promise;
  const releaseNew = setTokenGetter(async () => 'new-token');
  t.after(releaseOld);
  t.after(releaseNew);
  response.resolve(
    Response.json([{ name: 'Private org', viewerRole: 'owner' }]),
  );
  await rejected;
});

test('cleanup cannot erase a newer token getter and requests bypass HTTP caches', async (t) => {
  const fetchMock = t.mock.method(globalThis, 'fetch', async () =>
    Response.json([]),
  );
  const releaseOld = setTokenGetter(async () => 'old-token');
  const releaseNew = setTokenGetter(async () => 'new-token');
  t.after(releaseNew);
  releaseOld();
  await sessionFetch('https://example.test/api/organizations');
  const init = fetchMock.mock.calls[0]!.arguments[1] as RequestInit;
  assert.equal(
    new Headers(init.headers).get('Authorization'),
    'Bearer new-token',
  );
  assert.equal(init.cache, 'no-store');
  releaseNew();
  await assert.rejects(
    sessionFetch('https://example.test/api/organizations'),
    AuthSessionChangedError,
  );
  assert.equal(fetchMock.mock.callCount(), 1);
});

test('signing out during a request discards its response', async (t) => {
  const response = deferred<Response>();
  const started = deferred<void>();
  t.mock.method(globalThis, 'fetch', async () => {
    started.resolve();
    return response.promise;
  });
  const release = setTokenGetter(async () => 'old-token');
  t.after(release);
  const request = sessionFetch('https://example.test/api/tasks');
  const rejected = assert.rejects(request, AuthSessionChangedError);
  await started.promise;
  release();
  response.resolve(Response.json({ tasks: [{ title: 'Private task' }] }));
  await rejected;
});

test('an old durable sender cannot acquire credentials from a new account', async (t) => {
  const calls: string[] = [];
  t.mock.method(
    globalThis,
    'fetch',
    async (_url: unknown, options?: RequestInit) => {
      calls.push(new Headers(options?.headers).get('Authorization')!);
      return Response.json({ ok: true });
    },
  );
  const releaseAlice = setTokenGetter(async () => 'alice-token');
  const aliceFetch = captureSessionFetch();
  await aliceFetch('https://example.test/api/tasks');
  releaseAlice();
  const releaseBob = setTokenGetter(async () => 'bob-token');
  t.after(releaseBob);
  await assert.rejects(
    aliceFetch('https://example.test/api/tasks'),
    /sign-in changed/,
  );
  await sessionFetch('https://example.test/api/tasks');
  assert.deepEqual(calls, ['Bearer alice-token', 'Bearer bob-token']);
});
