import test from 'node:test';
import assert from 'node:assert/strict';
import { memoryRequest } from './memory';

test('memory controls reject requests and late responses after account/computer changes', async () => {
  let same = true, calls = 0;
  const result = { memories: [], notice: 'No saved memories' };
  assert.deepEqual(await memoryRequest({ action: 'list', projectId: 'project-a' }, () => same, async request => {
    calls++; assert.deepEqual(request, { action: 'memory', command: { action: 'list', projectId: 'project-a' } }); return result;
  }), result);
  await assert.rejects(memoryRequest({ action: 'list' }, () => same, async () => { calls++; same = false; return result; }), /changed/);
  await assert.rejects(memoryRequest({ action: 'list' }, () => same, async () => { calls++; return result; }), /Reconnect/);
  assert.equal(calls, 2);
});
test('memory controls reject malformed payloads instead of displaying unverified records', async () => {
  await assert.rejects(memoryRequest({ action: 'list' }, () => true, async () => ({ memories: [{ text: 'Unverified' }] }) as any));
});
