import test from 'node:test';
import assert from 'node:assert/strict';
import { ReadCache } from './readCache.js';

test('cached reads deduplicate requests, expire, and survive a failed refresh', async () => {
  let now = 0, calls = 0, release!: (value: string) => void;
  const cache = new ReadCache<string>(2, 100, value => value.length, () => now);
  const read = () => { calls++; return new Promise<string>(resolve => { release = resolve; }); };
  const first = cache.load('account/computer/repo/file', read);
  assert.equal(cache.load('account/computer/repo/file', read), first);
  await Promise.resolve(); assert.equal(calls, 1);
  release('first'); await first;
  assert.equal(await cache.load('account/computer/repo/file', read, 100), 'first');
  assert.equal(calls, 1);
  now = 101;
  const update = cache.load('account/computer/repo/file', read, 100);
  assert.equal(cache.peek('account/computer/repo/file'), 'first', 'revalidation leaves the cached view available');
  await Promise.resolve(); release('newer'); await update;
  await assert.rejects(cache.load('account/computer/repo/file', async () => { throw Error('offline'); }));
  assert.equal(cache.peek('account/computer/repo/file'), 'newer');
  assert.equal(cache.peek('another-account/computer/repo/file'), undefined);
});

test('cache eviction bounds memory and in-flight replies cannot restore cleared or locally changed entries', async () => {
  const cache = new ReadCache<string>(2, 6, value => value.length);
  cache.set('a', 'aaa'); cache.set('b', 'bbb'); cache.peek('a'); cache.set('c', 'ccc');
  assert.equal(cache.peek('b'), undefined);
  cache.set('large', 'oversized');
  assert.equal(cache.peek('large'), undefined);
  let release!: (value: string) => void;
  const pending = cache.load('a', () => new Promise<string>(resolve => { release = resolve; }));
  await Promise.resolve(); cache.clear(); release('old'); await pending;
  assert.equal(cache.peek('a'), undefined);
  const delayed = cache.load('a', () => new Promise<string>(resolve => { release = resolve; }));
  await Promise.resolve(); cache.set('a', 'edit'); release('old'); await delayed;
  assert.equal(cache.peek('a'), 'edit');
});
