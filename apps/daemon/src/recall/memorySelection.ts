import { recallTerms, type MemoryRecord } from '@lucidity/shared';

/** Why a memory is in the context: a standing preference, evidence for this question, or the newest records when there is no question. */
export type MemorySelectionReason = 'pinned' | 'match' | 'recent';

/** A match scoring below this share of the best match is too weak to inject. */
const WEAK_MATCH_SHARE = 0.5;

/** Rank before the verification cap, so older relevant records can compete with recent ones.
 * A question that matches nothing, including one with no searchable words such as "Why?", gets only
 * pinned records: unrelated memories are noise, not context. Only an absent question gets the newest. */
export function selectMemories(records: MemoryRecord[], query = ''): Array<{ memory: MemoryRecord; reason: MemorySelectionReason }> {
  const terms = recallTerms(query);
  const candidates = records.map(memory => ({ memory, words: new Set(`${memory.key} ${memory.text}`.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []),
    key: new Set(recallTerms(memory.key)) }));
  const weights = new Map(terms.map(term => [term,
    Math.log(1 + (records.length + 1) / (1 + candidates.filter(c => c.words.has(term)).length))]));
  const ranked = candidates.map(c => ({ memory: c.memory,
    score: terms.reduce((score, term) => score + (c.words.has(term) ? weights.get(term)! * (c.key.has(term) ? 2 : 1) : 0), 0) }));
  const best = Math.max(0, ...ranked.map(c => c.score));
  const reason = (c: { memory: MemoryRecord; score: number }): MemorySelectionReason | undefined =>
    c.memory.pinned ? 'pinned' : !query.trim() ? 'recent' : c.score > 0 && c.score >= best * WEAK_MATCH_SHARE ? 'match' : undefined;
  return ranked.map(c => ({ ...c, reason: reason(c) }))
    .filter((c): c is typeof c & { reason: MemorySelectionReason } => !!c.reason)
    .sort((a, b) => Number(!!b.memory.pinned) - Number(!!a.memory.pinned) || b.score - a.score ||
      b.memory.updatedAt.localeCompare(a.memory.updatedAt) || a.memory.id.localeCompare(b.memory.id))
    .map(({ memory, reason }) => ({ memory, reason }));
}
