import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { RuntimeStore } from '../runtimeStore.js';
import { MemoryStore } from './memories.js';

function fixture(t: test.TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'lucidity-memories-'));
  let runtime = new RuntimeStore(join(root, 'runtime.sqlite'));
  let authorized = true;
  const authorize = () => { if (!authorized) throw new Error('Account changed'); };
  let memory = new MemoryStore(runtime, authorize);
  t.after(() => { runtime.close(); rmSync(root, { recursive: true, force: true }); });
  return { root, get runtime() { return runtime; }, get memory() { return memory; },
    revoke() { authorized = false; }, restart() { runtime.close(); runtime = new RuntimeStore(join(root, 'runtime.sqlite')); memory = new MemoryStore(runtime, authorize); } };
}
const remember = (text = 'Prefers mornings', extra = {}) => ({ action: 'remember', operationId: randomUUID(), key: 'Work hours',
  text, certainty: 'explicit', ...extra });

test('legacy import preserves every bullet once without treating unknown facts as verified', t => {
  const f = fixture(t);
  const bullets = Array.from({ length: 70 }, (_, n) => `- Fact ${n}`).join('\n') + '\n- Fact 0\n';
  writeFileSync(join(f.root, 'MEMORY.md'), bullets);
  f.memory.importLegacy(f.root);
  f.restart();
  writeFileSync(join(f.root, 'MEMORY.md'), '- Later external edit\n');
  f.memory.importLegacy(f.root);
  assert.equal(f.memory.list().length, 71);
  assert.ok(f.memory.list().every(m => m.certainty === 'unknown' && m.provenance === 'legacy' && m.sources.length === 0));
});
test('receipts, key conflicts and optimistic versions prevent duplicate or lost updates', t => {
  const f = fixture(t), request = remember();
  const first = f.memory.mutate(request);
  assert.deepEqual(f.memory.mutate(request), first);
  assert.throws(() => f.memory.mutate({ ...request, text: 'Different input' }), /operation ID/);
  assert.throws(() => f.memory.mutate(remember('Prefers evenings')), /different value/);
  const correction = { action: 'correct', operationId: randomUUID(), id: first.id, expectedVersion: first.version, text: 'Prefers evenings', certainty: 'explicit' };
  const next = f.memory.mutate(correction);
  assert.equal(next.history[0]?.text, first.text);
  assert.throws(() => f.memory.mutate({ ...correction, operationId: randomUUID() }), /changed/);
  f.restart();
  assert.equal(f.memory.mutate(correction).version, 2);
  assert.equal(f.memory.list()[0]?.text, 'Prefers evenings');
});
test('forget scrubs histories, suppresses retained evidence and cannot replay or relearn forgotten facts', t => {
  const f = fixture(t), source = { id: 'original', revision: 'v1' };
  const request = remember('Prefers mornings', { sources: [source] });
  const first = f.memory.mutate(request);
  const forgotten = f.memory.mutate({ action: 'forget', operationId: randomUUID(), id: first.id, expectedVersion: first.version });
  assert.equal(forgotten.text, '');
  assert.equal(f.memory.mutate(request).text, '');
  f.restart();
  assert.equal(f.memory.list().length, 0);
  assert.equal(f.memory.allows({ id: 'original', text: 'Changed original' }), false);
  assert.equal(f.memory.allows({ id: 'summary', text: 'Paraphrase', sourceIds: [{ ...source, revision: 'v2' }] }), false);
  assert.throws(() => f.memory.mutate(remember('Different paraphrase', { certainty: 'inferred', sources: [source] })), /forgotten/);
  assert.throws(() => f.memory.mutate(remember()), /forgotten/);
  const restored = f.memory.mutate(remember('Prefers mornings', { reRemember: true, sources: [source] }));
  assert.notEqual(restored.id, first.id);
  assert.equal(f.memory.allows({ id: 'original', text: 'Changed original' }), true);
});
test('scopes stay separate and account revocation blocks reads and mutations', t => {
  const f = fixture(t);
  const personal = f.memory.mutate(remember());
  f.memory.mutate(remember('Prefers evenings', { projectId: 'project-a' }));
  assert.equal(f.memory.list().length, 1);
  assert.equal(f.memory.list('project-a').length, 1);
  assert.throws(() => f.memory.mutate({ action: 'forget', operationId: randomUUID(), id: personal.id, expectedVersion: 1, projectId: 'project-a' }), /scope/);
  assert.throws(() => f.memory.mutate(remember('Guess', { certainty: 'inferred' })), /supporting sources/);
  f.revoke();
  assert.throws(() => f.memory.list(), /Account/);
  assert.throws(() => f.memory.mutate(remember()), /Account/);
});
test('two SQLite connections serialize writes and incomplete transactions roll back', t => {
  const f = fixture(t), second = new RuntimeStore(join(f.root, 'runtime.sqlite'));
  try {
    const other = new MemoryStore(second, () => {});
    f.memory.mutate(remember());
    other.mutate(remember('Keep commits focused', { key: 'Commits' }));
    assert.equal(f.memory.list().length, 2);
    assert.throws(() => f.runtime.transaction(() => { f.runtime.delete('memories', f.memory.list()[0]!.id); throw new Error('crash'); }), /crash/);
    f.restart();
    assert.equal(f.memory.list().length, 2);
  } finally { second.close(); }
});

test('pinning is explicit, versioned, retained through ordinary corrections and cleared on forget', t => {
  const f = fixture(t);
  const first = f.memory.mutate(remember());
  assert.equal(first.pinned, undefined);
  assert.throws(() => f.memory.mutate(remember('Prefers mornings', { pinned: true })), /different value/);
  const correct = (prior: typeof first, extra = {}) => f.memory.mutate({ action: 'correct', operationId: randomUUID(),
    id: prior.id, expectedVersion: prior.version, text: prior.text, certainty: 'explicit', ...extra });
  const pinned = correct(first, { pinned: true });
  f.restart();
  assert.equal(f.memory.list()[0]!.pinned, true);
  const revised = correct(pinned, { text: 'Prefers evenings' });
  assert.equal(revised.pinned, true);
  assert.equal(revised.history.at(-1)!.pinned, true);
  assert.equal(correct(revised, { pinned: false }).pinned, false);
  const current = f.memory.list()[0]!;
  const forgotten = f.memory.mutate({ action: 'forget', operationId: randomUUID(), id: current.id, expectedVersion: current.version });
  assert.equal(forgotten.pinned, false);
});
