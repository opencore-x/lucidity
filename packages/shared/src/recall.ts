import { z } from 'zod';
import { ConversationSourceSchema } from './workspaces.js';
import { MemoryCommandSchema, MemoryResultSchema } from './memory.js';

export const RecallQuerySchema = z.object({
  query: z.string().trim().min(1).max(500),
  repoId: z.string().max(300).optional(),
  projectId: z.string().max(300).optional(),
  conversationId: z.string().max(1000).optional(),
  order: z.enum(['relevance', 'newest']).optional(),
  messagesOnly: z.boolean().optional(),
  limit: z.number().int().min(1).max(20).default(8),
  offset: z.number().int().min(0).max(10_000).default(0),
});
export type RecallQuery = z.infer<typeof RecallQuerySchema>;
export const RecallDocumentSchema = z.object({
  id: z.string(), revision: z.string(), title: z.string(), text: z.string(),
  href: z.string().optional(),
  kind: z.enum(['message', 'topic', 'project', 'milestone', 'task', 'comment', 'note', 'journal', 'memory']),
  authority: z.enum(['original', 'derived', 'live']),
  repoId: z.string().optional(), projectId: z.string().optional(), conversationId: z.string().optional(),
  recordedAt: z.string().optional(),
  savedAt: z.string().optional(),
  speaker: z.enum(['user', 'assistant']).optional(),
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
export const RecallHitSchema = RecallDocumentSchema.omit({ text: true }).extend({ excerpt: z.string() });
export const RecallResultSchema = z.object({
  hits: z.array(RecallHitSchema), nextOffset: z.number().optional(),
  coverage: z.array(z.object({ source: z.string(), status: z.enum(['available', 'partial', 'unavailable']), detail: z.string() })),
});
export const RecallReadResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), document: RecallDocumentSchema,
    related: z.array(RecallHitSchema).optional(), notice: z.string().optional(), nextOffset: z.number().optional() }),
  z.object({ status: z.enum(['unavailable', 'changed']), message: z.string() }),
]);
export type RecallReadResult = z.infer<typeof RecallReadResultSchema>;
export const RecallCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('memory'), command: MemoryCommandSchema }),
  z.object({ action: z.literal('search'), query: RecallQuerySchema }),
  z.object({ action: z.literal('project'), query: RecallQuerySchema }),
  z.object({ action: z.literal('personal'), source: z.enum(['notes', 'journal']), query: RecallQuerySchema }),
  z.object({ action: z.literal('note-source'), path: z.string().min(1).max(1000),
    vaultPath: z.string().min(1).max(4000), revision: z.string().min(1).max(100) }),
  z.object({ action: z.literal('read'), id: z.string().min(1).max(4000), revision: z.string().min(1).max(100),
    owner: z.string().max(100).optional(), offset: z.number().int().min(0).max(10_000_000).default(0) }),
]);
export type RecallCommand = z.input<typeof RecallCommandSchema>;
export const RecallResponseSchema = z.union([RecallReadResultSchema, RecallResultSchema, MemoryResultSchema]);
export type RecallResponse = z.infer<typeof RecallResponseSchema>;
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
