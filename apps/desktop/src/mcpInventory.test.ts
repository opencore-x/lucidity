import test from 'node:test';
import assert from 'node:assert/strict';
import { McpInventoryCache } from './mcpInventory.js';

const servers = [{ name: 'Lucidity', status: 'connected' as const, toolCount: 48 }];
test('MCP reopening reuses fresh results and shares a pending refresh without hiding cached data', async () => {
  let now = 0, calls = 0;
  const cache = new McpInventoryCache(() => {}, () => now);
  const fetch = async () => { calls++; return servers; };
  await cache.load('one', fetch);
  now = 29_999;
  await cache.load('one', fetch);
  assert.equal(calls, 1);
  now = 30_000;
  let finish!: (value: typeof servers) => void;
  const pending = cache.load('one', () => new Promise(resolve => { calls++; finish = resolve; }));
  assert.equal(cache.load('one', fetch, true), pending);
  assert.deepEqual(cache.get('one')?.servers, servers);
  assert.equal(cache.get('one')?.loading, true);
  await Promise.resolve(); finish([]); await pending;
  assert.equal(calls, 2);
  await cache.load('one', fetch);
  assert.equal(calls, 2, 'an empty successful inventory is also cached');
  assert.deepEqual(cache.get('one')?.servers, []);
  await cache.load('one', fetch, true);
  assert.equal(calls, 3, 'manual refresh bypasses freshness');
});

test('failed refreshes preserve the list and remain retryable; scopes and invalidated replies stay isolated', async () => {
  const cache = new McpInventoryCache(() => {});
  await cache.load('host/workspace/claude', async () => servers);
  await assert.rejects(cache.load('host/workspace/claude', async () => { throw Error('Disconnected'); }, true));
  assert.deepEqual(cache.get('host/workspace/claude')?.servers, servers);
  assert.match(cache.get('host/workspace/claude')!.error!, /Disconnected/);
  assert.equal(cache.get('host/workspace/codex'), undefined);
  let finish!: (value: typeof servers) => void;
  const old = cache.load('host/workspace/claude', () => new Promise(resolve => { finish = resolve; }));
  await Promise.resolve();
  cache.clear();
  await cache.load('host/workspace/claude', async () => []);
  finish(servers); await old;
  assert.deepEqual(cache.get('host/workspace/claude')?.servers, [], 'pre-reconnect results cannot replace the new inventory');
  assert.equal(cache.revision, 1);
});
