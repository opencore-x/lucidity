import test from 'node:test';
import assert from 'node:assert/strict';
import type { RecallDocument } from '@lucidity/shared';
import { recallContext, needsRecall } from './context.js';
import { hit } from './documents.js';
import { createLucidHarness } from '@lucidity/runtime';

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
  assert.deepEqual(searches, [{ query: 'billing', repoId: 'repo', limit: 3 },
    { query: 'billing', repoId: 'repo', limit: 3, order: 'newest', messagesOnly: true }]);
});

test('source speakers and excerpt limits survive the actual model prompt without inventing verification', async () => {
  const original: RecallDocument = { id: 'report', revision: 'one', kind: 'message', authority: 'original', speaker: 'assistant',
    title: 'Completion report', text: 'Billing is fixed. '.repeat(70), location: {}, savedAt: '2026-11-12T10:00:00Z',
    href: 'lucidity://recall/source?id=report&revision=one' };
  const user = { ...original, id: 'user', speaker: 'user' as const, text: 'Billing remains deferred.' };
  const recall = await recallContext({ search: () => ({ hits: [hit(original)], coverage: [] }),
    read: async () => ({ status: 'available', document: original, related: [hit(user)] }) }, 'Was billing fixed?', 'repo', () => {});
  const harness = createLucidHarness({ persona: 'Fixture', executor: { name: 'fixture', run: async input => {
    const packet = JSON.parse(JSON.parse(input.userPrompt.split('\n')[1]!).data.recall);
    assert.equal(packet.evidence[0].speaker, 'assistant');
    assert.equal(packet.evidence[0].savedAt, original.savedAt);
    assert.equal(packet.evidence[0].recordedAt, undefined);
    assert.equal(packet.evidence[0].excerptTruncated, true);
    assert.equal(packet.evidence[1].speaker, 'user');
    assert.equal(packet.evidence[1].excerptTruncated, false);
    assert.match(input.systemPrompt!, /proposed, explicitly agreed, reported implemented, and verified/);
    assert.match(input.systemPrompt!, /not whether its claim is true/);
    return { text: 'fixture' };
  } } });
  await harness.ask({ user: { name: 'Fixture' }, prompt: 'Was billing fixed?', recall });
});

test('expanding a derived topic cannot displace the recent correction with another old original', async () => {
  const documents: RecallDocument[] = ['old-one', 'old-two', 'new'].map(id => ({ id, revision: 'one', title: id,
    kind: 'message', authority: 'original', text: 'Billing details. '.repeat(200), location: {},
    href: `lucidity://recall/source?id=${id}&revision=one&owner=${'a'.repeat(64)}` }));
  const topic: RecallDocument = { ...documents[0]!, id: 'topic', kind: 'topic', authority: 'derived',
    sourceIds: documents.slice(0, 2).map(d => ({ id: d.id, revision: d.revision })) };
  const packet = JSON.parse((await recallContext({ search: (query: any) => ({ hits: query.order === 'newest' ? [hit(documents[2]!)] : [hit(topic)], coverage: [] }),
    read: async id => ({ status: 'available', document: documents.find(d => d.id === id)! }) }, 'Was billing fixed?', 'repo', () => {}))!);
  assert.deepEqual(packet.evidence.slice(0, 2).map((e: any) => e.id), ['old-one', 'new']);
});

test('ordinary historical questions trigger recall without turning future planning into history', async () => {
  const { codeRecallRepository } = await import('./query.js');
  for (const query of ["How many machines did we do in yesterday's visit to Acme?", 'What did I buy last week?',
    'Where were we during the last trip?', 'How much did we spend at Acme?']) assert.equal(needsRecall(query), true, query);
  assert.equal(needsRecall('How many machines do we need for tomorrow?'), false);
  assert.equal(codeRecallRepository("How many machines did we do in yesterday's visit to Acme?", 'code/app'), undefined);
  assert.equal(codeRecallRepository('How many virtual machines did we add to this repo yesterday?', 'code/app'), 'code/app');
  assert.equal(codeRecallRepository('What did we fix in the daemon yesterday?', 'code/app'), 'code/app');
  assert.equal(codeRecallRepository('What did we decide about storage?', 'code/app'), 'code/app');
});

test('nearby conversation is labelled apart from the match, with whether it names the subject', async () => {
  const match: RecallDocument = { id: 'selector', revision: 'one', kind: 'message', authority: 'original', speaker: 'user',
    title: 'Selector', text: 'The overlap came from the background selector being reused.', location: {}, repoId: 'display' };
  const later = { ...match, id: 'touch', text: 'Separate problem: touch now flashes. Issue solved after the debounce.' };
  const packet = JSON.parse((await recallContext({ search: () => ({ hits: [hit(match)], coverage: [] }),
    read: async () => ({ status: 'available', document: match, related: [hit(later)] }) }, 'Was the selector overlap fixed?', 'display', () => {}))!);
  const byId = Object.fromEntries(packet.evidence.map((e: any) => [e.id, e]));
  assert.equal(byId.selector.relation, 'match');
  assert.equal(byId.selector.subjectMatch, undefined);
  assert.equal(byId.touch.relation, 'nearby');
  assert.equal(byId.touch.subjectMatch, 'none');
  assert.match(packet.instruction, /different incident/);
  assert.match(packet.instruction, /one repository is not evidence that it reached another/);
});

test('an original reached through a matching topic is labelled with that topic, not as a match', async () => {
  const original: RecallDocument = { id: 'flashing', revision: 'one', kind: 'message', authority: 'original', speaker: 'user',
    title: 'Touch', text: 'Issue solved after flashing.', location: {}, repoId: 'display' };
  const topic = { ...hit({ ...original, id: 'topic', kind: 'topic', authority: 'derived', text: 'Selector overlap and touch flashing' }),
    sourceIds: [{ id: 'flashing', revision: 'one' }] };
  const packet = JSON.parse((await recallContext({ search: () => ({ hits: [topic], coverage: [] }),
    read: async () => ({ status: 'available', document: original, related: [] }) }, 'Was the selector overlap fixed?', 'display', () => {}))!);
  assert.deepEqual(packet.evidence.map((e: any) => [e.id, e.relation, e.topicId, e.subjectMatch]), [['flashing', 'topic', 'topic', 'none']]);
});

test('nearby messages that share only a broad word are told apart from ones about the subject', async () => {
  const base: RecallDocument = { id: 'corruption', revision: 'one', kind: 'message', authority: 'original', speaker: 'user',
    title: 'Display', text: 'Display corruption from the background selector.', location: {}, repoId: 'display' };
  const fonts = { ...base, id: 'fonts', text: 'Display fonts have rough glyph edges.' };
  const touch = { ...base, id: 'touch', text: 'Display touch flashing is solved.' };
  const sameIssue = { ...base, id: 'same', text: 'The display corruption came back once.' };
  const packet = JSON.parse((await recallContext({ search: () => ({ hits: [hit(base)], coverage: [] }),
    read: async () => ({ status: 'available', document: base, related: [hit(fonts), hit(touch), hit(sameIssue)] }) },
    'Was the display corruption fixed?', 'display', () => {}))!);
  const byId = Object.fromEntries(packet.evidence.map((e: any) => [e.id, e.subjectMatch]));
  assert.deepEqual(byId, { corruption: undefined, fonts: 'some', touch: 'some', same: 'all' });
});
