import { z } from 'zod';
import { ConversationSourceSchema } from './workspaces.js';

export const RecallQuerySchema = z.object({
  query: z.string().trim().min(1).max(500),
  repoId: z.string().max(300).optional(),
  projectId: z.string().max(300).optional(),
  conversationId: z.string().max(1000).optional(),
  limit: z.number().int().min(1).max(20).default(8),
  offset: z.number().int().min(0).max(10_000).default(0),
});
export type RecallQuery = z.infer<typeof RecallQuerySchema>;
export const RecallDocumentSchema = z.object({
  id: z.string(), revision: z.string(), title: z.string(), text: z.string(),
  kind: z.enum(['message', 'topic', 'project', 'milestone', 'task', 'comment', 'note', 'journal', 'memory']),
  authority: z.enum(['original', 'derived', 'live']),
  repoId: z.string().optional(), projectId: z.string().optional(), conversationId: z.string().optional(),
  recordedAt: z.string().optional(),
  location: z.object({
    repoId: z.string().optional(), workerId: z.string().optional(),
    source: ConversationSourceSchema.optional(),
    path: z.string().optional(), entityId: z.string().optional(),
  }),
  sources: z.array(ConversationSourceSchema).optional(),
  sourceIds: z.array(z.object({ id: z.string(), revision: z.string() })).optional(),
});
export type RecallDocument = z.infer<typeof RecallDocumentSchema>;
export type RecallHit = Omit<RecallDocument, 'text'> & { excerpt: string };
export interface RecallResult {
  hits: RecallHit[];
  nextOffset?: number;
  coverage: Array<{ source: string; status: 'available' | 'partial' | 'unavailable'; detail: string }>;
}

/** Literal terms only: callers cannot inject FTS operators or expensive expressions. */
export function recallTerms(query: string): string[] {
  const stop = new Set('a an and are as at be been by did do does for from had has have how i in is it its me my of on or our should that the their them then there this to was we were what when where which who why will with would you your'.split(' '));
  return [...new Set((query.toLowerCase().match(/[\p{L}\p{N}_-]+/gu) ?? []).filter(t => !stop.has(t)))].slice(0, 24);
}
