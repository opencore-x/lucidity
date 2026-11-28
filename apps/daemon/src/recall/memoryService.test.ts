import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { RecallDocument, RecallReadResult } from '@lucidity/shared';
import { RuntimeStore } from '../runtimeStore.js';
import { MemoryStore } from './memories.js';
import { MemoryService } from './memoryService.js';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'memory-service-')), runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
  t.after(() => { runtime.close(); rmSync(root, { recursive: true, force: true }); });
  const store = new MemoryStore(runtime, () => {});
  let source: RecallReadResult = { status: 'available', document: { id: 'original', revision: 'one',
    kind: 'message', authority: 'original', title: 'Original', text: 'Prefers mornings', location: {}, conversationId: 'chat' } };
  let access = true;
  const service = new MemoryService(store, { read: async () => source, authorize() {}, project: async () => { if (!access) throw new Error('Revoked'); } }, root);
  return { root, store, service, change: (value: RecallReadResult) => { source = value; }, revoke: () => { access = false; } };
}
const remember = (extra = {}) => ({ action: 'remember', operationId: randomUUID(), text: 'Prefers mornings', key: 'Work hours',
  certainty: 'explicit', sources: [{ id: 'original', revision: 'one' }], ...extra });

test('memory activity spans overlapping automatic and explicit reads and settles on failure', async t => {
  const f = fixture(t);
  const saved = (await f.service.command(remember())).memories[0]!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  let reads = 0, allowed = true;
  const service = new MemoryService(f.store, {
    authorize() { if (!allowed) throw Error('Revoked'); }, project: async () => {},
    read: async () => {
      if (++reads === 1) await gate;
      return { status: 'available', document: { id: 'original', revision: 'one', kind: 'message', authority: 'original',
        title: 'Original', text: saved.text, location: {} } };
    },
  }, f.root);
  const activity: boolean[] = [];
  const unsubscribe = service.subscribeActivity(checking => activity.push(checking));
  const automatic = service.context();
  assert.deepEqual(activity, [true]);
  await service.command({ action: 'list' });
  assert.deepEqual(activity, [true]);
  allowed = false;
  release();
  await assert.rejects(automatic, /Revoked/);
  assert.deepEqual(activity, [true, false]);
  await assert.rejects(service.command({ action: 'list' }), /Revoked/);
  allowed = true;
  await service.command(remember({ key: 'Another preference', sources: [] }));
  assert.deepEqual(activity, [true, false]);
  await service.command({ action: 'list' });
  assert.deepEqual(activity, [true, false, true, false]);
  unsubscribe();
  await service.context();
  assert.deepEqual(activity, [true, false, true, false]);
});

test('changed/deleted sources disappear from context and exports, and are visibly unavailable in inspection', async t => {
  const f = fixture(t);
  await f.service.command(remember());
  assert.match((await f.service.context())!, /Prefers mornings/);
  for (const status of ['changed', 'unavailable'] as const) {
    f.change({ status, message: 'Original unavailable' });
    assert.equal(await f.service.context(), undefined);
    const result = await f.service.command({ action: 'list' });
    assert.equal(result.memories[0]?.text, '');
    assert.equal(result.memories[0]?.evidenceStatus, status);
    assert.doesNotMatch(readFileSync(join(f.root, 'MEMORY.export.md'), 'utf8'), /Prefers mornings/);
  }
});
test('forget suppresses the supporting conversation, including assistant paraphrases, without deleting originals', async t => {
  const f = fixture(t);
  const first = (await f.service.command(remember())).memories[0]!;
  await f.service.command({ action: 'forget', operationId: randomUUID(), id: first.id, expectedVersion: first.version });
  assert.equal(await f.service.context(), undefined);
  assert.equal(f.store.allows({ id: 'assistant-copy', text: 'Morning hours suit you.', conversationId: 'chat' }), false);
  assert.equal(f.store.allows({ id: 'other', text: 'Unrelated conversation', conversationId: 'other-chat' }), true);
  assert.doesNotMatch(readFileSync(join(f.root, 'MEMORY.export.md'), 'utf8'), /Prefers mornings/);
});
test('summary evidence is rejected and revoked projects cannot expose scoped records', async t => {
  const f = fixture(t);
  const doc: RecallDocument = { id: 'original', revision: 'one', kind: 'topic', authority: 'derived', title: 'Summary', text: 'Claim', location: {} };
  f.change({ status: 'available', document: doc });
  await assert.rejects(f.service.command(remember()), /original user/);
  f.change({ status: 'available', document: { ...doc, kind: 'message', authority: 'original', speaker: 'assistant' } });
  await assert.rejects(f.service.command(remember()), /original user/);
  f.change({ status: 'available', document: { ...doc, kind: 'task', authority: 'live', projectId: 'project-a' } });
  await assert.rejects(f.service.command(remember()), /project scope/);
  await f.service.command(remember({ projectId: 'project-a' }));
  f.revoke();
  await assert.rejects(f.service.command({ action: 'list', projectId: 'project-a' }), /Revoked/);
  assert.equal(await f.service.context(), undefined);
});

test('a forget during evidence retrieval wins over pending context and export snapshots', async t => {
  const f = fixture(t);
  const saved = (await f.service.command(remember())).memories[0]!;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  const service = new MemoryService(f.store, { authorize() {}, project: async () => {}, read: async () => {
    await gate;
    return { status: 'available', document: { id: 'original', revision: 'one', title: 'Original', text: saved.text,
      kind: 'message', authority: 'original', location: {} } };
  } }, f.root);
  const pending = service.context();
  f.store.mutate({ action: 'forget', operationId: randomUUID(), id: saved.id, expectedVersion: saved.version });
  release();
  assert.equal(await pending, undefined);
});

test('forget retains conversation suppression after its source is changed or deleted', async t => {
  const f = fixture(t);
  const saved = (await f.service.command(remember())).memories[0]!;
  f.change({ status: 'changed', message: 'Edited after learning' });
  await f.service.command({ action: 'forget', operationId: randomUUID(), id: saved.id, expectedVersion: saved.version });
  assert.equal(f.store.allows({ id: 'assistant-copy', text: 'A paraphrase', conversationId: 'chat' }), false);
});

test('slow or failed evidence cannot stall fresh context or expose unverified text', async t => {
  const f = fixture(t);
  await f.service.command(remember());
  const service = new MemoryService(f.store, { authorize() {}, project: async () => {},
    read: async () => new Promise(() => {}) }, f.root, 10);
  assert.equal(await service.context(), undefined);
  const result = await service.command({ action: 'list' });
  assert.equal(result.memories[0]?.text, '');
  assert.doesNotMatch(readFileSync(join(f.root, 'MEMORY.export.md'), 'utf8'), /Prefers mornings/);
});

test('a later correction cannot silently relearn a forgotten fact through another record', async t => {
  const f = fixture(t);
  const old = (await f.service.command(remember())).memories[0]!;
  await f.service.command({ action: 'forget', operationId: randomUUID(), id: old.id, expectedVersion: old.version });
  const other = (await f.service.command(remember({ key: 'Other', text: 'Different fact', sources: [] }))).memories[0]!;
  await assert.rejects(f.service.command({ action: 'correct', operationId: randomUUID(), id: other.id,
    expectedVersion: other.version, text: old.text, sources: [], certainty: 'explicit' }), /forgotten/);
});

test('question selection finds old relevant memories beyond the recent cap and retains pinned preferences', async t => {
  const f = fixture(t);
  const old = f.store.mutate(remember({ key: 'Billing retry policy', text: 'Retry billing only after reconnecting.', sources: [] }));
  const pinned = f.store.mutate(remember({ key: 'Reply style', text: 'Keep replies concise.', sources: [], pinned: true }));
  for (let n = 0; n < 60; n++) f.store.mutate(remember({ key: `Unrelated ${n}`, text: `Garden detail ${n}`, sources: [] }));
  const packet = JSON.parse((await f.service.context('Was the billing retry fixed?'))!);
  assert.deepEqual(packet.memories.map((m: any) => m.id), [pinned.id, old.id]);
  assert.equal(packet.omittedRecords, 60);
  assert.equal(packet.omittedPinnedRecords, 0);
  assert.deepEqual(packet.scope, { personal: true });
  assert.deepEqual(packet.memories.map((m: any) => m.selectedBecause), ['pinned', 'match']);
  const noMatch = JSON.parse((await f.service.context('Quantum aquarium'))!);
  assert.deepEqual(noMatch.memories.map((m: any) => m.id), [pinned.id], 'a question that matches nothing gets no unrelated memories');
  assert.match(noMatch.coverage, /left out, not absent/);
  const unsearchable = JSON.parse((await f.service.context('Why?'))!);
  assert.deepEqual(unsearchable.memories.map((m: any) => m.id), [pinned.id], 'a question with no searchable words is still a question');
  const general = JSON.parse((await f.service.context())!);
  assert.equal(general.memories.length, 50, 'without a question, the newest memories still fill the context');
  assert.equal(general.memories[1].selectedBecause, 'recent');
});

test('a weak match on a common word does not ride along with a strong match', async t => {
  const f = fixture(t);
  const strong = f.store.mutate(remember({ key: 'DWIN overlap', text: 'DWIN screens overlapped after the selector change.', sources: [] }));
  f.store.mutate(remember({ key: 'Jaquar batch', text: 'Finished 16 screens in the machine batch.', sources: [] }));
  for (let n = 0; n < 10; n++) f.store.mutate(remember({ key: `Other ${n}`, text: `Unrelated note ${n}`, sources: [] }));
  const packet = JSON.parse((await f.service.context('Why do the DWIN screens overlap?'))!);
  assert.deepEqual(packet.memories.map((m: any) => m.id), [strong.id]);
});

test('selection matches later words, keeps project scope explicit and rechecks project access', async t => {
  const f = fixture(t);
  f.store.mutate(remember({ key: 'Long record', text: Array.from({ length: 35 }, (_, n) => `word${n}`).join(' ') + ' billing', sources: [] }));
  const project = f.store.mutate(remember({ key: 'Project billing', text: 'Billing belongs to this project.', projectId: 'project-a', sources: [] }));
  f.store.mutate(remember({ key: 'Other billing', text: 'Private other project', projectId: 'project-b', sources: [], pinned: true }));
  const personal = JSON.parse((await f.service.context('billing'))!);
  assert.equal(personal.memories.length, 1);
  const scoped = JSON.parse((await f.service.context('billing', 'project-a'))!);
  assert.equal(scoped.memories.length, 2);
  assert.ok(scoped.memories.some((m: any) => m.id === project.id));
  assert.equal(scoped.scope.projectId, 'project-a');
  f.revoke();
  await assert.rejects(f.service.context('billing', 'project-a'), /Revoked/);
});

test('slow evidence does not discard a usable pinned preference', async t => {
  const f = fixture(t);
  const pinned = f.store.mutate(remember({ key: 'Style', text: 'Keep replies short.', pinned: true, sources: [] }));
  f.store.mutate(remember());
  const service = new MemoryService(f.store, { authorize() {}, project: async () => {}, read: async () => new Promise(() => {}) }, f.root, 10);
  const packet = JSON.parse((await service.context())!);
  assert.deepEqual(packet.memories.map((m: any) => m.id), [pinned.id]);
  assert.equal(packet.omittedRecords, 1);
});

test('selected memory carries the verified original, never a generated paraphrase as evidence', async t => {
  const f = fixture(t);
  f.change({ status: 'available', document: { id: 'original', revision: 'one',
    kind: 'message', authority: 'original', speaker: 'user', title: 'Visit',
    text: 'Yesterday at Acme we serviced seven machines.', location: {}, repoId: 'visits/log' } });
  await f.service.command(remember({ text: 'Acme visit: seven machines' }));
  const packet = JSON.parse((await f.service.context('How many machines at Acme?'))!);
  assert.deepEqual(packet.memories[0].sources, [{ id: 'original', revision: 'one',
    authority: 'original', kind: 'message', speaker: 'user', repoId: 'visits/log',
    excerpt: 'Yesterday at Acme we serviced seven machines.', excerptTruncated: false }]);
  f.change({ status: 'available', document: { id: 'original', revision: 'one', kind: 'note',
    authority: 'original', title: 'Long note', text: 'x'.repeat(701), location: {} } });
  const long = JSON.parse((await f.service.context())!).memories[0].sources[0];
  assert.equal(long.excerpt.length, 700);
  assert.equal(long.excerptTruncated, true);
});

test('explicit note evidence is kept without substituting the current prompt', async t => {
  const f = fixture(t);
  const doc: RecallDocument = { id: 'note', revision: 'note-v1', kind: 'note', authority: 'original',
    title: 'Visit record', text: 'Acme: seven machines.', location: { path: 'Visits/Acme.md' } };
  const service = new MemoryService(f.store, { authorize() {}, project: async () => {},
    read: async () => ({ status: 'available', document: doc }),
    current: () => { throw new Error('Must not substitute current turn for explicit note evidence'); } }, f.root);
  const saved = (await service.command(remember({ text: doc.text, sources: [{ id: doc.id, revision: doc.revision }] }), 'current-turn')).memories[0]!;
  assert.deepEqual(saved.sources, [{ id: doc.id, revision: doc.revision }]);
  const source = JSON.parse((await service.context('Acme'))!).memories[0].sources[0];
  assert.equal(source.kind, 'note'); assert.equal(source.excerpt, doc.text);
});
