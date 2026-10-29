import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync, rmSync, symlinkSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { RecallQuerySchema } from '@lucidity/shared';
import { PersonalRecall } from './personal.js';
import { sourceId } from './documents.js';

test('note search reads current files, marks incomplete coverage and excludes private records and symlinks', async () => {
  const root = mkdtempSync(join(tmpdir(), 'recall-notes-'));
  const vault = join(root, 'notes'); mkdirSync(vault);
  writeFileSync(join(vault, 'choice.md'), '# Architecture\nKeep SQLite.');
  writeFileSync(join(root, 'outside.md'), 'SQLite secret');
  symlinkSync(join(root, 'outside.md'), join(vault, 'escape.md'));
  writeFileSync(join(vault, '.hidden.md'), 'SQLite hidden');
  const recall = new PersonalRecall(async () => { throw new Error('No API reads for notes'); }, vault);
  try {
    const query = RecallQuerySchema.parse({ query: 'SQLite' });
    const result = await recall.search('notes', query);
    assert.equal(result.hits.length, 1); assert.equal(result.coverage[0]!.status, 'partial');
    const source = result.hits[0]!;
    assert.equal((await recall.read(source.id, source.revision)).status, 'available');
    writeFileSync(join(vault, 'choice.md'), '# Architecture\nUse corrected wording.');
    assert.equal((await recall.read(source.id, source.revision)).status, 'changed');
    assert.equal((await recall.search('notes', query)).hits.length, 0);
    for (const path of ['escape.md', '../outside.md', '.hidden.md'])
      assert.equal((await recall.read(sourceId({ kind: 'note', entityId: path }), 'revision')).status, 'unavailable');
    rmSync(join(vault, 'choice.md'));
    assert.equal((await recall.read(source.id, source.revision)).status, 'unavailable');
    assert.equal((await recall.search('notes', { ...query, projectId: 'shared-project' })).coverage[0]!.status, 'unavailable');
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('private journal hydrates corrected words, omits conflicts and reports pending downloads', async () => {
  const day = { localDate: '2026-10-20', segments: [
    { id: 's1', capturedAt: '2026-10-20T10:00:00Z', transcript: 'Visit wrong place', correctedTranscript: 'Visit Jaquar', conflicts: [] as unknown[] },
  ] };
  const backend = {
    search: async () => [{ id: 's1', path: day.localDate }], day: async () => day,
    getSnapshot: () => ({ pending: 1 }),
  };
  const recall = new PersonalRecall(async () => { throw new Error('Private journal must not read hosted transcripts'); }, undefined, async () => backend as any);
  const query = RecallQuerySchema.parse({ query: 'Jaquar' });
  const result = await recall.search('journal', query), source = result.hits[0]!;
  assert.match(source.excerpt, /Visit Jaquar/); assert.doesNotMatch(source.excerpt, /wrong place/);
  assert.equal(result.coverage[0]!.status, 'partial');
  day.segments[0]!.correctedTranscript = 'Visit new location';
  assert.equal((await recall.read(source.id, source.revision)).status, 'changed');
  assert.equal((await recall.search('journal', query)).hits.length, 0);
  day.segments[0]!.conflicts = ['unresolved'];
  assert.equal((await recall.read(source.id, source.revision)).status, 'unavailable');
});

test('offline private storage and changes of storage never fall back to hosted content', async () => {
  let apiCalls = 0;
  const request = async <T>(): Promise<T> => { apiCalls++; throw new Error('Unexpected hosted read'); };
  const offline = new PersonalRecall(request, undefined, async () => { throw new Error('Pending migration'); });
  const query = RecallQuerySchema.parse({ query: 'Jaquar' });
  assert.equal((await offline.search('journal', query)).coverage[0]!.status, 'unavailable');
  assert.equal(apiCalls, 0);
  const backend = { search: async () => [], getSnapshot: () => ({ pending: 0 }) };
  let calls = 0;
  const changed = new PersonalRecall(request, undefined, async () => ++calls === 1 ? backend as any : undefined);
  assert.equal((await changed.search('journal', query)).coverage[0]!.status, 'unavailable');
  assert.equal(apiCalls, 0);
});

test('hosted journal uses the same source contract and discards captures deleted since search', async () => {
  const recall = new PersonalRecall(async <T>(path: string): Promise<T> => {
    if (path.startsWith('/api/journal/search?')) return { matches: [{ segmentId: 'removed', localDate: '2026-10-20' }], nextOffset: 10 } as T;
    return { localDate: '2026-10-20', segments: [] } as T;
  }, undefined, async () => undefined);
  const result = await recall.search('journal', RecallQuerySchema.parse({ query: 'Jaquar' }));
  assert.deepEqual(result.hits, []); assert.equal(result.nextOffset, 10); assert.equal(result.coverage[0]!.status, 'partial');
});
