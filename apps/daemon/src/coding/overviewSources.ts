import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod';
import { ConversationOverviewContentSchema, type ConversationOverview, type ConversationSource } from '@lucidity/shared';

export interface OverviewEntry {
  role: 'user' | 'assistant'; text: string; outcome?: string; source: ConversationSource; savedAt?: string;
}

export function overviewEntry(identity: Omit<ConversationSource, 'version' | 'revision'>,
  role: OverviewEntry['role'], text: string, outcome?: string): OverviewEntry {
  const revision = createHash('sha256').update(JSON.stringify({ role, text, outcome })).digest('hex');
  return { role, text, ...(outcome ? { outcome } : {}), source: { ...identity, version: 1, revision } };
}

export const sourceKey = (source: ConversationSource) => JSON.stringify([
  source.conversationId, source.kind, source.requestId, source.messageId, source.revision,
]);
export const recallMessageId = (source: ConversationSource) => createHash('sha256')
  .update(JSON.stringify([source.conversationId, source.kind, source.requestId, source.messageId])).digest('hex');

const topic = ConversationOverviewContentSchema.shape.topics.element;
export const OverviewGenerationSchema = z.object({
  title: ConversationOverviewContentSchema.shape.title,
  summary: ConversationOverviewContentSchema.shape.summary,
  topics: z.array(z.object({
    id: z.string().nullable(), mergedFrom: z.array(z.string()).max(12),
    title: topic.shape.title, summary: topic.shape.summary,
    sources: z.array(z.string()).min(1).max(8),
    decisions: z.array(z.object({ text: z.string().trim().min(1).max(300),
      sources: z.array(z.string()).min(1).max(4),
      completionSources: z.array(z.string()).max(4).default([]) })).max(5),
  })).min(1).max(12),
});

/** Tokens are scoped to the supplied history, never accepted as arbitrary message IDs. */
export function overviewEvidence(entries: OverviewEntry[], previous?: ConversationOverview) {
  const tokens = new Map(entries.map((entry, index) => [sourceKey(entry.source), `s${index}`]));
  const byToken = new Map(entries.map((entry, index) => [`s${index}`, entry]));
  const tokenFor = (source: ConversationSource) => {
    const token = tokens.get(sourceKey(source));
    if (!token) throw new Error('The overview refers to changed or unavailable history.');
    return token;
  };
  const prior = previous ? { title: previous.title, summary: previous.summary,
    topics: previous.topics.map(t => ({ id: t.id, mergedFrom: [], title: t.title,
      summary: t.summary, sources: (t.sources ?? []).map(tokenFor),
      decisions: t.decisions.map((text, i) => ({ text, sources: (t.decisionSources?.[i] ?? []).map(tokenFor),
        completionSources: (t.decisionCompletionSources?.[i] ?? []).map(tokenFor) })) })) } : null;
  const allowed = new Set(prior?.topics.flatMap(t => [...t.sources, ...t.decisions.flatMap(d => [...d.sources, ...d.completionSources])]) ?? []);
  return { prior, tokenFor,
    allowBatch(batch: OverviewEntry[]) { for (const entry of batch) allowed.add(tokenFor(entry.source)); },
    resolve(ids: string[], purpose: 'topic' | 'decision' | 'completion' = 'topic'): ConversationSource[] {
      return [...new Set(ids)].map(id => {
        const entry = byToken.get(id);
        if (!allowed.has(id) || !entry || (purpose === 'decision' && entry.role !== 'user'))
          throw new Error('The overview cited an unsupplied source or attributed an assistant statement to the user.');
        if (purpose === 'completion' && entry.role === 'assistant' && (entry.source.kind !== 'reply' || entry.outcome !== 'done'))
          throw new Error('Completion must cite a user confirmation or a successful assistant reply.');
        return entry.source;
      });
    },
  };
}

export function groundedOverview(content: z.infer<typeof OverviewGenerationSchema>,
  evidence: ReturnType<typeof overviewEvidence>, previous?: ConversationOverview): ConversationOverview {
  const previousIds = new Set(previous?.topics.map(t => t.id) ?? []);
  const usedIds = new Set<string>();
  return { title: content.title, summary: content.summary, sourceVersion: 1, updatedAt: new Date().toISOString(),
    topics: content.topics.map(t => {
      for (const id of [t.id, ...t.mergedFrom].filter((id): id is string => id !== null)) {
        if (!previousIds.has(id) || usedIds.has(id)) throw new Error('Invalid or reused topic identity.');
        usedIds.add(id);
      }
      const sources = evidence.resolve(t.sources);
      const decisionSources = t.decisions.map(d => evidence.resolve(d.sources, 'decision'));
      const decisionCompletionSources = t.decisions.map(d => evidence.resolve(d.completionSources, 'completion'));
      const dates = [...sources, ...decisionSources.flat(), ...decisionCompletionSources.flat()].flatMap(s => s.recordedAt ? [s.recordedAt] : []).sort();
      const mergedFrom = [...new Set([...t.mergedFrom,
        ...(previous?.topics.filter(p => p.id === t.id || t.mergedFrom.includes(p.id!)).flatMap(p => p.mergedFrom ?? []) ?? [])])];
      return { id: t.id ?? randomUUID(), title: t.title, summary: t.summary, sources,
        decisions: t.decisions.map(d => d.text), decisionSources, decisionCompletionSources,
        ...(mergedFrom.length ? { mergedFrom } : {}),
        ...(dates.length ? { firstRecordedAt: dates[0], lastRecordedAt: dates.at(-1) } : {}) };
    }) };
}
