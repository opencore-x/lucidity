import { z } from 'zod';

export const CONVERSATION_SEARCH_BATCH = 64;
export const CONVERSATION_SEARCH_HITS = 16;
export const CONVERSATION_SEARCH_QUERY_LIMIT = 512;
export const CONVERSATION_SEARCH_PREVIEW = 1_600;

const savedId = z.string().min(1).max(128);
export const CONVERSATION_OCCURRENCE_SEARCH = 'conversation-search-occurrences';

const occurrence = z.number().int().min(0).max(48_000);
const query = z.string().trim().min(1).max(CONVERSATION_SEARCH_QUERY_LIMIT);
export const ConversationSearchRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scan'), query, before: savedId.optional() }),
  z.object({ kind: z.literal('scan-newer'), query, after: savedId.optional() }),
  z.object({ kind: z.literal('context'), query, turnId: savedId }),
  z.object({ kind: z.literal('occurrence'), query, turnId: savedId, index: z.union([occurrence, z.literal('last')]) }),
]);
export type ConversationSearchRequest = z.infer<typeof ConversationSearchRequestSchema>;

const preview = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(CONVERSATION_SEARCH_PREVIEW + 2),
  match: z.tuple([z.number().int().nonnegative(), z.number().int().positive()]).optional(),
});
const scan = { revision: z.string(), partial: z.boolean(), hits: z.array(savedId).max(CONVERSATION_SEARCH_HITS) };
const context = { revision: z.string(), turnId: savedId, messages: z.array(preview).max(15) };
export const ConversationSearchResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scan'), ...scan, nextBefore: savedId.optional() }),
  z.object({ kind: z.literal('scan-newer'), ...scan, nextAfter: savedId.optional() }),
  z.object({ kind: z.literal('context'), ...context }),
  z.object({ kind: z.literal('occurrence'), ...context, index: occurrence, total: occurrence.min(1) }),
]);
export type ConversationSearchResult = z.infer<typeof ConversationSearchResultSchema>;

export function conversationSearchPattern(term: string) {
  return new RegExp(term.trim().replaceAll('\u00a0', ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function conversationSearchMatches(text: string, pattern: RegExp) {
  return text.replaceAll('\u00a0', ' ').matchAll(pattern);
}

export function conversationSearchExcerpt(role: 'user' | 'assistant', text: string, match?: [number, number]): z.infer<typeof preview> {
  const start = Math.max(0, (match?.[0] ?? 0) - 320);
  const end = start + CONVERSATION_SEARCH_PREVIEW;
  const offset = (start ? 1 : 0) - start;
  return {
    role,
    text: (start ? '…' : '') + text.slice(start, end) + (end < text.length ? '…' : ''),
    ...(match ? { match: [match[0] + offset, match[1] + offset] } : {}),
  };
}
