import assert from 'node:assert/strict';
import { beforeEach, test } from 'node:test';
import { createEarlyPreviewRouter, type EarlyPreviewRequest } from './earlyPreview.js';
import { resetRateLimits } from '../lib/rateLimit.js';

beforeEach(resetRateLimits);
const valid = { email: '  Alex@Example.com ', platforms: ['iOS', 'Android', 'iOS'], consent: true };
async function post(router: ReturnType<typeof createEarlyPreviewRouter>, body: unknown = valid, headers = {}) {
  return router.request('https://lucidity.build/', {
    method: 'POST', headers: { Origin: 'https://lucidity.build', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
  });
}

test('waits for durable acceptance and normalizes a multi-device request', async () => {
  let saved: EarlyPreviewRequest | undefined;
  let release!: () => void;
  const durable = new Promise<void>(resolve => { release = resolve; });
  const router = createEarlyPreviewRouter(async request => { saved = request; await durable; });
  let finished = false;
  const response = post(router).then(value => { finished = true; return value; });
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(finished, false);
  release();
  const result = await response;
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.deepEqual(saved, { email: 'alex@example.com', platforms: ['iOS', 'Android'], consent: true });
  assert.doesNotMatch(await result.text(), /alex|invitation sent/i);
});

test('rejects foreign origins, unsafe bodies and invalid choices without saving', async () => {
  let writes = 0;
  const router = createEarlyPreviewRouter(async () => { writes++; });
  assert.equal((await post(router, valid, { Origin: 'https://unrelated.example' })).status, 403);
  assert.equal((await post(router, valid, { Origin: '' })).status, 403);
  assert.equal((await post(router, valid, { 'Content-Type': 'text/plain' })).status, 415);
  for (const changes of [{ email: 'invalid' }, { platforms: [] }, { platforms: ['Windows'] }, { consent: false }, { extra: 'field' }]) {
    assert.equal((await post(router, { ...valid, ...changes })).status, 400);
  }
  assert.equal((await post(router, { ...valid, email: 'a'.repeat(5000) })).status, 413);
  assert.equal((await router.request('https://lucidity.build/', { method: 'POST', headers: { Origin: 'https://lucidity.build', 'Content-Type': 'application/json' }, body: '{broken' })).status, 400);
  assert.equal(writes, 0);
});

test('returns an honest retryable error without exposing storage errors', async () => {
  const router = createEarlyPreviewRouter(async () => { throw Error('database: alex@example.com'); });
  const response = await post(router);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /database|alex|on the list/);
});

test('accepts explicit tester preferences and preserves omission from older forms', async () => {
  const saved: EarlyPreviewRequest[] = [];
  const router = createEarlyPreviewRouter(async request => { saved.push(request); });
  for (const choice of [true, false, undefined]) {
    assert.equal((await post(router, { ...valid, willingToTest: choice })).status, 200);
  }
  assert.deepEqual(saved.map(request => request.willingToTest), [true, false, undefined]);
  assert.equal((await post(router, { ...valid, willingToTest: 'yes' })).status, 400);
});

test('limits repeats by normalized address and has a global request ceiling', async () => {
  const router = createEarlyPreviewRouter(async () => {});
  for (let n = 0; n < 3; n++) assert.equal((await post(router)).status, 200);
  const limited = await post(router, { ...valid, email: 'alex@example.com' });
  assert.equal(limited.status, 429);
  assert.ok(Number(limited.headers.get('Retry-After')) > 0);
  resetRateLimits();
  for (let n = 0; n < 60; n++) assert.equal((await post(router, { ...valid, email: `guest${n}@example.com` })).status, 200);
  assert.equal((await post(router, { ...valid, email: 'another@example.com' })).status, 429);
});
