import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { DesktopConnection } from './connection.js';
import type { HostReadRequest, HostReadResult } from './hostReadClient.js';
import { OFFLINE_DISCOVERY_PAGES, discoverOfflineWorkspaces, selectOfflineConversation } from './offlineDiscovery.js';

const computerId = 'computer';
const main = { repoId: 'fixture/main', label: 'Main', revision: '3' };
const worker = { repoId: 'fixture/main', workerId: '01900000-0000-7000-8000-0000000000aa', label: 'Worktree 1', revision: '0' };

function reader(pages: (typeof main | typeof worker)[][], history?: (request: HostReadRequest) => HostReadResult) {
  const requests: HostReadRequest[] = [];
  return { requests, async read(request: HostReadRequest): Promise<HostReadResult> {
    requests.push(request);
    if (request.kind === 'discoverWorkspaces') {
      const index = request.page?.after ? Number(JSON.parse(request.page.after)[1].slice(-1)) : 0;
      const workspaces = pages[index] ?? [];
      return { status: 'ready', computerId, response: { kind: 'workspaceDiscovery', requestId: request.id, workspaces,
        ...(index + 1 < pages.length ? { next: JSON.stringify(['page', `p${index + 1}`]) } : {}) } };
    }
    if (history) return history(request);
    assert.equal(request.kind, 'workspaces');
    return { status: 'ready', computerId, response: { kind: 'workspaces', requestId: request.id, snapshot: { workers: [] } } };
  } };
}

test('cold startup discovers, then reads the chosen conversation at its discovered revision', async () => {
  const fake = reader([[main, worker]]);
  const { signal } = new AbortController();
  const started = await selectOfflineConversation(fake, { signal });
  assert.equal(started.status, 'ready');
  assert.ok(started.status === 'ready');
  assert.deepEqual(started.selection, main);
  assert.deepEqual(fake.requests.map(({ id: _, ...rest }) => rest), [
    { kind: 'discoverWorkspaces' },
    { kind: 'workspaces', command: { action: 'history', repoId: main.repoId, revision: '3', checkout: true } },
  ]);
  // A saved choice still listed wins. Its old revision is never sent.
  const preferred = reader([[main, worker]]);
  const chosen = await selectOfflineConversation(preferred, { preferred: { repoId: worker.repoId, workerId: worker.workerId }, signal });
  assert.ok(chosen.status === 'ready');
  assert.deepEqual(chosen.selection, worker);
  assert.deepEqual(preferred.requests[1], { id: preferred.requests[1]!.id, kind: 'workspaces',
    command: { action: 'history', repoId: worker.repoId, revision: '0', workerId: worker.workerId } });
  // A saved choice the grant no longer lists falls back to what it does list.
  const gone = await selectOfflineConversation(reader([[main]]), { preferred: { repoId: 'fixture/other' }, signal });
  assert.ok(gone.status === 'ready');
  assert.deepEqual(gone.selection, main);
  assert.deepEqual(await selectOfflineConversation(reader([[]]), { signal }), { status: 'empty', computerId });
});

test('discovery pages are followed with the returned cursor and stop at the page bound', async () => {
  const pages = Array.from({ length: OFFLINE_DISCOVERY_PAGES + 2 }, (_, index) => [{ ...main, repoId: `repo-${index}` }]);
  const fake = reader(pages);
  const listed = await discoverOfflineWorkspaces(fake, new AbortController().signal);
  assert.ok(listed.status === 'ready');
  assert.equal(listed.workspaces.length, OFFLINE_DISCOVERY_PAGES);
  assert.equal(fake.requests.length, OFFLINE_DISCOVERY_PAGES);
  assert.equal((fake.requests[0] as { page?: unknown }).page, undefined);
  assert.deepEqual((fake.requests[1] as { page?: unknown }).page, { after: JSON.stringify(['page', 'p1']) });
});

test('denial, a changed computer, a stale revision or cancellation ends startup without a retry', async () => {
  const { signal } = new AbortController();
  const refused = { async read(request: HostReadRequest): Promise<HostReadResult> {
    assert.equal(request.kind, 'discoverWorkspaces');
    return { status: 'denied' };
  } };
  assert.deepEqual(await selectOfflineConversation(refused, { signal }), { status: 'denied' });
  const absent = { async read(): Promise<HostReadResult> { return { status: 'unavailable' }; } };
  assert.deepEqual(await selectOfflineConversation(absent, { signal }), { status: 'unavailable' });

  // The conversation was cleared between discovery and the history read: the host refuses it.
  const stale = reader([[main]], () => ({ status: 'denied' }));
  assert.deepEqual(await selectOfflineConversation(stale, { signal }), { status: 'denied' });
  assert.equal(stale.requests.length, 2);

  const moved = reader([[main]], request => ({ status: 'ready', computerId: 'another-computer',
    response: { kind: 'workspaces', requestId: request.id, snapshot: { workers: [] } } }));
  assert.deepEqual(await selectOfflineConversation(moved, { signal }), { status: 'denied' });

  const controller = new AbortController();
  const cancelled = reader([[main]], () => { assert.fail('History must not be read after cancellation'); });
  const read = cancelled.read;
  cancelled.read = async request => { const result = await read(request); controller.abort(); return result; };
  assert.deepEqual(await selectOfflineConversation(cancelled, { signal: controller.signal }), { status: 'denied' });
  assert.equal(cancelled.requests.length, 1);
});

test('DesktopConnection offers offline selection only behind the host read gate', async t => {
  const directory = await mkdtemp(path.join(tmpdir(), 'lucidity-offline-discovery-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const connection = new DesktopConnection({
    directory, apiUrl: 'https://offline.invalid', webUrl: 'https://offline.invalid', name: 'Fixture Desktop', release: 'fixture',
    encryption: { available: async () => true, encrypt: async value => Buffer.from(value), decrypt: async bytes => bytes.toString() },
    openBrowser: async () => assert.fail('Unexpected browser open'), emit: () => {},
  });
  t.after(() => connection.close());
  assert.equal(connection.hostReads, undefined);
  assert.deepEqual(await connection.selectOfflineConversation(), { status: 'unavailable' });
});
