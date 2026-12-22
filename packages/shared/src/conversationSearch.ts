import { z } from 'zod';

export const CONVERSATION_SEARCH_BATCH = 64;
export const CONVERSATION_SEARCH_HITS = 16;
export const CONVERSATION_SEARCH_QUERY_LIMIT = 512;
export const CONVERSATION_SEARCH_PREVIEW = 1_600;

const savedId = z.string().min(1).max(128);
const query = z.string().trim().min(1).max(CONVERSATION_SEARCH_QUERY_LIMIT);
export const ConversationSearchRequestSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scan'), query, before: savedId.optional() }),
  z.object({ kind: z.literal('context'), query, turnId: savedId }),
]);
export type ConversationSearchRequest = z.infer<typeof ConversationSearchRequestSchema>;

const preview = z.object({
  role: z.enum(['user', 'assistant']),
  text: z.string().max(CONVERSATION_SEARCH_PREVIEW + 2),
  match: z.tuple([z.number().int().nonnegative(), z.number().int().positive()]).optional(),
});
export const ConversationSearchResultSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scan'), revision: z.string(), nextBefore: savedId.optional(), partial: z.boolean(),
    hits: z.array(savedId).max(CONVERSATION_SEARCH_HITS) }),
  z.object({ kind: z.literal('context'), revision: z.string(), turnId: savedId,
    messages: z.array(preview).max(15) }),
]);
export type ConversationSearchResult = z.infer<typeof ConversationSearchResultSchema>;

export function conversationSearchPattern(term: string) {
  return new RegExp(term.trim().replaceAll('\u00a0', ' ').replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'giu');
}

export function conversationSearchHit(text: string, pattern: RegExp) {
  const match = text.replaceAll('\u00a0', ' ').matchAll(pattern).next().value;
  return match?.index === undefined ? undefined : [match.index, match.index + match[0].length] as [number, number];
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
