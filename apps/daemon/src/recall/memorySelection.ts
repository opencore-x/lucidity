import { recallTerms, type MemoryRecord } from '@lucidity/shared';

/** Rank before the verification cap, so older relevant records can compete with recent ones. */
export function selectMemories(records: MemoryRecord[], query = ''): MemoryRecord[] {
  const terms = recallTerms(query);
  const candidates = records.map(memory => ({ memory, words: new Set(`${memory.key} ${memory.text}`.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []),
    key: new Set(recallTerms(memory.key)) }));
  const weights = new Map(terms.map(term => [term,
    Math.log(1 + (records.length + 1) / (1 + candidates.filter(c => c.words.has(term)).length))]));
  const ranked = candidates.map(c => ({ memory: c.memory,
    score: terms.reduce((score, term) => score + (c.words.has(term) ? weights.get(term)! * (c.key.has(term) ? 2 : 1) : 0), 0) }));
  const hasMatch = ranked.some(c => c.score > 0);
  return ranked.filter(c => c.memory.pinned || !hasMatch || c.score > 0)
    .sort((a, b) => Number(!!b.memory.pinned) - Number(!!a.memory.pinned) || b.score - a.score ||
      b.memory.updatedAt.localeCompare(a.memory.updatedAt) || a.memory.id.localeCompare(b.memory.id))
    .map(c => c.memory);
}
