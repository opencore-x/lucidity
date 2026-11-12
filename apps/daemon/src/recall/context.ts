import { createHash, randomUUID } from 'node:crypto';
import type { RecallHit } from '@lucidity/shared';
import type { RecallService } from './service.js';
import { needsRecall, recallSubjectTerms } from './query.js';

export { needsRecall } from './query.js';

/** Read only bounded evidence; the provider can use the same tools to investigate beyond this initial packet. */
export async function recallContext(service: Pick<RecallService, 'search' | 'read'>, query: string, repoId?: string,
  log: (event: object) => void = event => console.info('[recall]', JSON.stringify(event))): Promise<string | undefined> {
  if (!needsRecall(query)) return undefined;
  const id = randomUUID(), started = performance.now();
  const evidence: Array<Pick<RecallHit, 'id' | 'revision' | 'authority' | 'kind' | 'speaker' | 'recordedAt' | 'savedAt' | 'excerpt' | 'href'> &
    { excerptTruncated: boolean }> = [];
  let coverage: unknown;
  try {
    const terms = recallSubjectTerms(query).join(' ').slice(0, 500);
    if (!terms) return JSON.stringify({ retrievalId: id, scope: repoId ? { repoId } : 'personal', evidence: [],
      coverage: 'Automatic recall did not search because the subject is unspecified. Resolve references such as "this" from the current conversation, then use search_conversations. This is not evidence of absence.' });
    const result = service.search({ query: terms, repoId, limit: 3 });
    coverage = result.coverage;
    const add = (source: RecallHit) => {
      if (evidence.some(e => e.id === source.id)) return;
      const entry = { id: source.id, revision: source.revision, authority: source.authority, kind: source.kind,
        speaker: source.speaker, recordedAt: source.recordedAt, savedAt: source.savedAt,
        href: source.href, excerpt: source.excerpt.slice(0, 700),
        excerptTruncated: source.excerpt.length > 700 || source.excerpt.startsWith('… ') || source.excerpt.endsWith(' …') };
      if (JSON.stringify({ evidence: [...evidence, entry], coverage }).length <= 3500) evidence.push(entry);
    };
    for (const selected of result.hits) {
      const refs = selected.kind === 'topic' ? selected.sourceIds?.slice(-2) ?? [] : [selected];
      for (const ref of refs) {
        const read = await service.read(ref.id, ref.revision);
        if (read.status !== 'available') continue;
        const { text, ...source } = read.document;
        add({ ...source, excerpt: text });
        // Include the latest context before filling the budget with other lexical matches.
        if ('related' in read && Array.isArray(read.related)) for (const related of [...read.related].reverse()) add(related);
      }
    }
    log({ id, sourceIds: evidence.map(e => createHash('sha256').update(e.id).digest('hex')),
      durationMs: Math.round(performance.now() - started), chars: JSON.stringify(evidence).length,
      coverage: result.coverage.map(c => ({ source: c.source, status: c.status })) });
    return JSON.stringify({ retrievalId: id, scope: repoId ? { repoId } : 'personal', evidence, coverage,
      instruction: 'Initial bounded evidence only. Read originals with read_recall_source; investigate later corrections and live task state before answering. No matches are not proof of absence.' });
  } catch {
    log({ id, durationMs: Math.round(performance.now() - started), coverage: 'unavailable' });
    return JSON.stringify({ retrievalId: id, evidence: [], coverage: 'Conversation recall is currently unavailable, not empty.' });
  }
}
