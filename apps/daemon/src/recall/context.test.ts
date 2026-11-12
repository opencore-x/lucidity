import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecallDocument } from '@lucidity/shared';
import { recallContext, needsRecall } from './context.js';
import { hit } from './documents.js';

test('automatic recall is scoped, bounded, includes later corrections and logs no private text', async () => {
  const old: RecallDocument = { id: 'private-source-name', revision: 'old', kind: 'message', authority: 'original',
    title: 'Private decision', text: 'Choose Postgres. '.repeat(300), location: {}, repoId: 'private-repo' };
  const latest = { ...old, id: 'corrected', revision: 'new', text: 'Correction: keep local SQLite.' };
  let searches = 0;
  const events: object[] = [];
  const service = {
    search: (input: any) => { searches++; assert.equal(input.repoId, 'private-repo'); return { hits: [hit(old)], coverage: [] }; },
    read: async () => ({ status: 'available' as const, document: old, related: [hit(latest)] }),
  };
  assert.equal(await recallContext(service, 'Format this function', 'private-repo', e => events.push(e)), undefined);
  assert.equal(searches, 0);
  const packet = await recallContext(service, 'What did we decide about storage?', 'private-repo', e => events.push(e));
  assert.ok(packet!.length <= 4500);
  const parsed = JSON.parse(packet!);
  assert.equal(parsed.scope.repoId, 'private-repo');
  assert.ok(parsed.evidence.some((e: any) => e.excerpt.includes('Correction: keep local SQLite')));
  assert.doesNotMatch(JSON.stringify(events), /private-source-name|private-repo|Postgres|SQLite|decide/);
});

test('recall failure supplies a coverage notice instead of breaking the current chat', async () => {
  const packet = await recallContext({ search: () => { throw new Error('Private error body'); }, read: async () => { throw new Error('unused'); } },
    'Why did we decide on storage?', undefined, () => {});
  assert.match(packet!, /unavailable, not empty/);
  assert.doesNotMatch(packet!, /Private error body/);
});

test('status questions trigger recall and vague follow-ups require a subject instead of unrelated matches', async () => {
  for (const query of ['Was this already fixed?', 'Did we ship the billing fix?', 'Has the billing change been merged?',
    'Was billing deferred?', 'Is billing resolved yet?']) assert.equal(needsRecall(query), true, query);
  assert.equal(needsRecall('Format this function'), false);
  const searches: unknown[] = [];
  const service = { search: (query: unknown) => { searches.push(query); return { hits: [], coverage: [] }; },
    read: async () => { throw new Error('No sources to read'); } };
  const vague = JSON.parse((await recallContext(service, 'Was this already fixed?', 'repo', () => {}))!);
  assert.equal(searches.length, 0);
  assert.match(vague.coverage, /subject is unspecified/);
  assert.deepEqual(vague.scope, { repoId: 'repo' });
  await recallContext(service, 'Did we ship the billing fix?', 'repo', () => {});
  assert.deepEqual(searches, [{ query: 'billing', repoId: 'repo', limit: 3 }]);
});
