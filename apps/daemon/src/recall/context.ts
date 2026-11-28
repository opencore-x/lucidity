import { createHash, randomUUID } from 'node:crypto';
import { recallTerms, type RecallHit } from '@lucidity/shared';
import type { RecallService } from './service.js';
import { needsRecall, recallSubjectTerms } from './query.js';
import { hit } from './documents.js';

export { needsRecall } from './query.js';

/** Read only bounded evidence; the provider can use the same tools to investigate beyond this initial packet. */
export async function recallContext(service: Pick<RecallService, 'search' | 'read'>, query: string, repoId?: string,
  log: (event: object) => void = event => console.info('[recall]', JSON.stringify(event))): Promise<string | undefined> {
  if (!needsRecall(query)) return undefined;
  const id = randomUUID(), started = performance.now();
  const evidence: Array<Pick<RecallHit, 'id' | 'revision' | 'authority' | 'kind' | 'speaker' | 'recordedAt' | 'savedAt' | 'excerpt' | 'href' | 'repoId' | 'projectId' | 'conversationId'> &
    { excerptTruncated: boolean; relation: 'match' | 'topic' | 'nearby'; topicId?: string; subjectMatch?: 'all' | 'some' | 'none' }> = [];
  try {
    const subjects = recallSubjectTerms(query);
    // Keep a quoted phrase whole, so "selector 0" can't match a message about selector 1.
    const phrases = [...query.matchAll(/"([^"]+)"/g)].map(match => match[1]!.replaceAll('"', '').trim()).filter(Boolean);
    const phraseWords = new Set(phrases.flatMap(phrase => recallTerms(phrase)));
    const terms = [...phrases.map(phrase => `"${phrase}"`), ...subjects.filter(term => !phraseWords.has(term))].join(' ').slice(0, 500);
    if (!terms) return JSON.stringify({ retrievalId: id, scope: repoId ? { repoId } : { repositories: 'all' }, evidence: [],
      coverage: 'Automatic recall did not search because the subject is unspecified. Resolve references such as "this" from the current conversation, then use search_conversations. This is not evidence of absence.' });
    const result = service.search({ query: terms, repoId, limit: 3 });
    const recent = service.search({ query: terms, repoId, limit: 3, order: 'newest', messagesOnly: true });
    const groups: Array<{ source: RecallHit; related: RecallHit[]; topicId?: string }> = [];
    const seen = new Set<string>();
    let unavailableSources = 0;
    // Reserve the first slots for the strongest match and recent originals before nearby context.
    const selectedHits = [result.hits[0], ...recent.hits, ...result.hits.slice(1)].filter((h): h is RecallHit => !!h);
    for (const selected of selectedHits) {
      const refs = selected.kind === 'topic' ? selected.sourceIds?.slice(-2) ?? [] : [selected];
      for (const ref of refs) {
        if (seen.has(ref.id)) continue;
        seen.add(ref.id);
        const read = await service.read(ref.id, ref.revision);
        if (read.status !== 'available') { unavailableSources++; continue; }
        groups.push({ source: hit(read.document, subjects), related: read.related ?? [], ...(selected.kind === 'topic' ? { topicId: selected.id } : {}) });
      }
    }
    const newest = recent.hits.map(h => groups.find(g => g.source.id === h.id)).find(g => !!g);
    // Only a direct hit is a match. An original reached through a matching topic is labelled with that topic,
    // because the topic summary matched, not necessarily this message.
    const matched = new Set(groups.filter(g => !g.topicId).map(g => g.source.id));
    const viaTopic = new Map(groups.filter(g => g.topicId).map(g => [g.source.id, g.topicId!]));
    const subjectMatch = (excerpt: string) => {
      const text = excerpt.toLowerCase(), found = subjects.filter(term => text.includes(term)).length;
      return found === 0 ? 'none' as const : found === subjects.length ? 'all' as const : 'some' as const;
    };
    const priority = [groups[0]?.source, newest?.source].filter((source): source is RecallHit => !!source);
    const candidates = [...priority, ...[...(groups[0]?.related ?? [])].reverse(),
      ...groups.map(g => g.source), ...groups.slice(1).flatMap(g => [...g.related].reverse())]
      .filter((source, index, all) => all.findIndex(other => other.id === source.id) === index);
    const packet = () => JSON.stringify({ retrievalId: id, scope: repoId ? { repoId } : { repositories: 'all' }, evidence,
      coverage: result.coverage, omittedRecords: candidates.length - evidence.length, unavailableSources,
      searches: [{ query: terms, order: 'relevance', nextOffset: result.nextOffset },
        { query: terms, order: 'newest', messagesOnly: true, nextOffset: recent.nextOffset }],
      instruction: 'Initial bounded evidence only. Read originals and candidate corrections before answering. Recent matches are not automatically superseding decisions. ' +
        'Nearby evidence is surrounding conversation, not a search match, and topic evidence was reached through a matching summary; either may concern a different incident, ' +
        'so check subjectMatch and the text. A resolution applies only to the issue it names. ' +
        'A fix recorded in one repository is not evidence that it reached another. Check live task state. Follow search pagination for more evidence; no matches are not proof of absence.' });
    for (const source of candidates) {
      evidence.push({ id: source.id, revision: source.revision, authority: source.authority, kind: source.kind,
        speaker: source.speaker, recordedAt: source.recordedAt, savedAt: source.savedAt,
        repoId: source.repoId, projectId: source.projectId, conversationId: source.conversationId,
        href: source.href, excerpt: source.excerpt.slice(0, 700),
        relation: matched.has(source.id) ? 'match' : viaTopic.has(source.id) ? 'topic' : 'nearby',
        ...(viaTopic.has(source.id) && !matched.has(source.id) ? { topicId: viaTopic.get(source.id) } : {}),
        ...(matched.has(source.id) ? {} : { subjectMatch: subjectMatch(source.excerpt) }),
        excerptTruncated: source.excerpt.length > 700 || source.excerpt.startsWith('… ') || source.excerpt.endsWith(' …') });
      if (packet().length > 4500) evidence.pop();
    }
    log({ id, sourceIds: evidence.map(e => createHash('sha256').update(e.id).digest('hex')),
      durationMs: Math.round(performance.now() - started), chars: JSON.stringify(evidence).length,
      coverage: result.coverage.map(c => ({ source: c.source, status: c.status })) });
    return packet();
  } catch {
    log({ id, durationMs: Math.round(performance.now() - started), coverage: 'unavailable' });
    return JSON.stringify({ retrievalId: id, evidence: [], coverage: 'Conversation recall is currently unavailable, not empty.' });
  }
}
