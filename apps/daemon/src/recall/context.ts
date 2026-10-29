import { createHash, randomUUID } from 'node:crypto';
import { recallTerms, type RecallHit } from '@lucidity/shared';
import type { RecallService } from './service.js';

export const needsRecall = (query: string) => /\b(remember|recall|decid\w*|previous\w*|earlier|last time|leave|left|context|history|why|resume|continue|agreed?|unfinished|still|next)\b/i.test(query);

/** Read only bounded evidence; the provider can use the same tools to investigate beyond this initial packet. */
export async function recallContext(service: Pick<RecallService, 'search' | 'read'>, query: string, repoId?: string,
  log: (event: object) => void = event => console.info('[recall]', JSON.stringify(event))): Promise<string | undefined> {
  if (!needsRecall(query)) return undefined;
  const id = randomUUID(), started = performance.now();
  const evidence: Array<Pick<RecallHit, 'id' | 'revision' | 'authority' | 'kind' | 'recordedAt' | 'excerpt' | 'href'>> = [];
  let coverage: unknown;
  try {
    const terms = recallTerms(query).join(' ').slice(0, 500);
    if (!terms) return undefined;
    const result = service.search({ query: terms, repoId, limit: 3 });
    coverage = result.coverage;
    const add = (source: RecallHit) => {
      if (evidence.some(e => e.id === source.id)) return;
      const entry = { id: source.id, revision: source.revision, authority: source.authority, kind: source.kind,
        recordedAt: source.recordedAt, href: source.href, excerpt: source.excerpt.slice(0, 700) };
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
