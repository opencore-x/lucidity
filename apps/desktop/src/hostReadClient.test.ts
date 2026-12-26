import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { HostReadClient, type HostReadRequest } from './hostReadClient.js';

const id = '01900000-0000-7000-8000-000000000099';
const request: HostReadRequest = { id, kind: 'workspaces', command: { action: 'history', checkout: true, repoId: 'repo', revision: '1' } };
const credential = { peer: { accountId: 'account', deviceId: 'device', computerId: 'computer', protocol: 1 },
  token: 'a'.repeat(64), expiresAt: 10_000 };

// Same-computer reads are Mac only, and Windows cannot listen on a socket file.
test('a history reply is read with and without older turns, and nothing else is accepted', { skip: process.platform === 'win32' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'hr-'));
  const socketPath = join(directory, 's');
  let snapshot: Record<string, unknown> = { workers: [] };
  const server = createServer((_request, response) =>
    response.end(JSON.stringify({ kind: 'workspaces', requestId: id, snapshot })));
  await new Promise<void>(resolve => server.listen(socketPath, resolve));
  t.after(async () => { server.close(); await rm(directory, { recursive: true, force: true }); });
  const client = new HostReadClient({ target: async () => ({ socketPath, credential }), isCurrent: () => true, now: () => 0 });
  const read = () => client.read(request, new AbortController().signal);

  for (const reply of [{ workers: [] }, { workers: [], nextBefore: 'older-run' }]) {
    snapshot = reply;
    assert.deepEqual(await read(), { status: 'ready', computerId: 'computer',
      response: { kind: 'workspaces', requestId: id, snapshot: reply } });
  }
  snapshot = { workers: [], openedCheckouts: ['other'] };
  assert.deepEqual(await read(), { status: 'denied' });
});
