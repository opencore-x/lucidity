import assert from 'node:assert/strict';
import test from 'node:test';
import { discoveryCursor, matchesDiscoveryPage, pageDiscovery, parseDiscoveryReply } from './workspaceDiscovery.js';

const id = '01900000-0000-7000-8000-000000000010';
const entries = [
  { repoId: 'b', label: 'Main', revision: '4' },
  { repoId: 'a', workerId: '01900000-0000-7000-8000-0000000000bb', label: 'Worktree 2', revision: '0' },
  { repoId: 'a', label: 'Main', revision: '2' },
  { repoId: 'a', workerId: '01900000-0000-7000-8000-0000000000aa', label: 'Worktree 1', revision: '0' },
];

test('pages discovery in a stable order with an exclusive cursor', () => {
  const first = pageDiscovery(entries, { limit: 2 });
  assert.ok(first);
  assert.deepEqual(first.workspaces.map(discoveryCursor), [discoveryCursor(entries[2]!), discoveryCursor(entries[3]!)]);
  assert.equal(first.next, discoveryCursor(entries[3]!));
  const second = pageDiscovery(entries, { limit: 2, after: first.next });
  assert.ok(second);
  assert.deepEqual(second.workspaces, [entries[1], entries[0]]);
  assert.equal(second.next, undefined);
  assert.deepEqual(pageDiscovery(entries, { after: discoveryCursor(entries[0]!) }), { workspaces: [] });
  for (const after of ['not json', '["a"]', '[1,2]', '{}']) assert.equal(pageDiscovery(entries, { after }), undefined);
  for (const page of [{ limit: 2 }, { limit: 2, after: first.next }])
    assert.ok(matchesDiscoveryPage({ kind: 'workspaceDiscovery', requestId: id, ...pageDiscovery(entries, page)! }, page));
});

test('accepts only a bounded reply to the same request', () => {
  const reply = { kind: 'workspaceDiscovery', requestId: id, workspaces: [entries[2]] };
  assert.deepEqual(parseDiscoveryReply(reply, id), reply);
  assert.equal(parseDiscoveryReply(reply, '01900000-0000-7000-8000-000000000011'), undefined);
  assert.equal(parseDiscoveryReply({ ...reply, extra: true }, id), undefined);
  assert.equal(parseDiscoveryReply({ ...reply, workspaces: [{ ...entries[2], branch: 'main' }] }, id), undefined);
  assert.equal(parseDiscoveryReply({ ...reply, workspaces: [{ ...entries[2], label: 'x'.repeat(201) }] }, id), undefined);
  assert.equal(parseDiscoveryReply({ ...reply, workspaces: [{ ...entries[2], workerId: 'not-a-uuid' }] }, id), undefined);
  assert.equal(parseDiscoveryReply(reply, id, { after: 'bad' }), undefined);
});
