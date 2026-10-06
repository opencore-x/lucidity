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
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((r, j) => {
    resolve = r;
    reject = j;
  });
  return { promise, resolve, reject };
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

test('cancelled token lookup retries fresh once for concurrent requests and ignores a late old token', async (t) => {
  const old = deferred<string>();
  const fresh = deferred<string>();
  const argumentsSeen: unknown[][] = [];
  let cached = old.promise;
  t.after(setTokenGetter(function (...args) {
    argumentsSeen.push(args);
    if (!args[0]) return cached;
    return fresh.promise.then((token) => {
      cached = Promise.resolve(token);
      return token;
    });
  }));
  const sent: string[] = [];
  t.mock.method(globalThis, 'fetch', async (_url: unknown, options?: RequestInit) => {
    sent.push(new Headers(options?.headers).get('Authorization')!);
    return Response.json({ ok: true });
  });
  const controller = new AbortController();
  const abandoned = sessionFetch('https://example.test/api/tasks', { signal: controller.signal });
  const rejected = assert.rejects(abandoned, { name: 'AbortError' });
  const secondController = new AbortController();
  const oldWaiter = sessionFetch('https://example.test/api/projects', { signal: secondController.signal });
  const secondRejected = assert.rejects(oldWaiter, { name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await rejected;
  const first = sessionFetch('https://example.test/api/tasks');
  const second = sessionFetch('https://example.test/api/projects');
  await Promise.resolve();
  assert.deepEqual(argumentsSeen, [[], [{ skipCache: true }]]);
  secondController.abort();
  await secondRejected;
  old.resolve('late-old-token');
  await Promise.resolve();
  await Promise.resolve();
  const third = sessionFetch('https://example.test/api/milestones');
  assert.equal(sent.length, 0);
  assert.equal(argumentsSeen.length, 2);
  fresh.resolve('fresh-token');
  await Promise.all([first, second, third]);
  await sessionFetch('https://example.test/api/tasks');
  assert.deepEqual(argumentsSeen, [[], [{ skipCache: true }], []]);
  assert.deepEqual(sent, Array(4).fill('Bearer fresh-token'));
});

test('failed forced lookup stays fresh and a detached rejection cannot replace its successor', async (t) => {
  const old = deferred<string>();
  const retry = deferred<string>();
  const argumentsSeen: unknown[][] = [];
  t.after(setTokenGetter(function (...args) {
    argumentsSeen.push(args);
    if (!args[0]) return old.promise;
    if (argumentsSeen.length === 2) return Promise.reject(new Error('Network unavailable'));
    return retry.promise;
  }));
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  const controller = new AbortController();
  const abandoned = sessionFetch('https://example.test/api/tasks', { signal: controller.signal });
  const rejected = assert.rejects(abandoned, { name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await rejected;
  await assert.rejects(sessionFetch('https://example.test/api/tasks'), /Network unavailable/);
  const current = sessionFetch('https://example.test/api/tasks');
  await Promise.resolve();
  old.reject(new Error('Late network failure'));
  await Promise.resolve();
  await Promise.resolve();
  const concurrent = sessionFetch('https://example.test/api/projects');
  assert.deepEqual(argumentsSeen, [[], [{ skipCache: true }], [{ skipCache: true }]]);
  retry.resolve('fresh-token');
  await Promise.all([current, concurrent]);
  assert.equal(fetchMock.mock.callCount(), 2);
});

test('already cancelled requests do not acquire a token or send HTTP', async (t) => {
  let calls = 0;
  t.after(setTokenGetter(async () => { calls++; return 'token'; }));
  const fetchMock = t.mock.method(globalThis, 'fetch');
  const controller = new AbortController();
  controller.abort();
  await assert.rejects(sessionFetch('https://example.test/api/tasks', { signal: controller.signal }), { name: 'AbortError' });
  assert.equal(calls, 0);
  assert.equal(fetchMock.mock.callCount(), 0);
});

test('cancellation after token acquisition discards the response without bypassing healthy auth', async (t) => {
  const started = deferred<void>();
  const response = deferred<Response>();
  const argumentsSeen: unknown[][] = [];
  t.after(setTokenGetter(async function (...args) { argumentsSeen.push(args); return 'token'; }));
  let calls = 0;
  t.mock.method(globalThis, 'fetch', () => {
    if (++calls === 1) { started.resolve(); return response.promise; }
    return Promise.resolve(Response.json({ ok: true }));
  });
  const controller = new AbortController();
  const pending = sessionFetch('https://example.test/api/tasks', { signal: controller.signal });
  const rejected = assert.rejects(pending, { name: 'AbortError' });
  await started.promise;
  controller.abort();
  response.resolve(Response.json({ private: true }));
  await rejected;
  await sessionFetch('https://example.test/api/tasks');
  assert.deepEqual(argumentsSeen, [[], []]);
});

test('switching accounts during a forced token lookup prevents old HTTP and resets retry state', async (t) => {
  const old = deferred<string>();
  const fresh = deferred<string>();
  const releaseAlice = setTokenGetter((options) => options ? fresh.promise : old.promise);
  t.after(releaseAlice);
  const fetchMock = t.mock.method(globalThis, 'fetch', async () => Response.json({ ok: true }));
  const controller = new AbortController();
  const abandoned = sessionFetch('https://example.test/api/tasks', { signal: controller.signal });
  const aborted = assert.rejects(abandoned, { name: 'AbortError' });
  await Promise.resolve();
  controller.abort();
  await aborted;
  const aliceFetch = captureSessionFetch();
  const aliceRetry = aliceFetch('https://example.test/api/tasks');
  const changed = assert.rejects(aliceRetry, AuthSessionChangedError);
  await Promise.resolve();
  const bobArguments: unknown[][] = [];
  t.after(setTokenGetter(async function (...args) { bobArguments.push(args); return 'bob-token'; }));
  fresh.resolve('alice-token');
  old.resolve('old-alice-token');
  await changed;
  await assert.rejects(aliceFetch('https://example.test/api/tasks'), AuthSessionChangedError);
  await sessionFetch('https://example.test/api/tasks');
  assert.equal(fetchMock.mock.callCount(), 1);
  const options = fetchMock.mock.calls[0]!.arguments[1] as RequestInit;
  assert.equal(new Headers(options.headers).get('Authorization'), 'Bearer bob-token');
  assert.deepEqual(bobArguments, [[]]);
});
