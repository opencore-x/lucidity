import { z } from 'zod';

export const MemorySourceSchema = z.object({ id: z.string().min(1).max(4000), revision: z.string().min(1).max(100) });
const certainty = z.enum(['explicit', 'inferred', 'unknown']);
const content = z.object({ text: z.string(), certainty, sources: z.array(MemorySourceSchema), pinned: z.boolean().optional() });
export const MemoryRecordSchema = content.extend({
  sources: z.array(MemorySourceSchema.extend({ href: z.string().optional() })),
  id: z.string(), key: z.string(), projectId: z.string().optional(), version: z.number().int(),
  state: z.enum(['active', 'forgotten']), provenance: z.enum(['user', 'source', 'legacy']),
  createdAt: z.string(), updatedAt: z.string(),
  history: z.array(content.extend({ version: z.number().int(), at: z.string() })),
  evidenceStatus: z.enum(['available', 'unknown', 'changed', 'unavailable', 'forgotten']).optional(),
});
export type MemoryRecord = z.infer<typeof MemoryRecordSchema>;
const scope = { projectId: z.string().min(1).max(300).optional() };
const mutation = { operationId: z.string().uuid(), ...scope };
const fact = { text: z.string().trim().min(1).max(4000), certainty: z.enum(['explicit', 'inferred']),
  currentSourceQuote: z.string().trim().min(1).max(4000).optional(),
  sources: z.array(MemorySourceSchema).max(8).default([]), pinned: z.boolean().optional() };
export const MemoryCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), ...scope, includeForgotten: z.boolean().default(false),
    offset: z.number().int().min(0).max(100000).default(0), limit: z.number().int().min(1).max(100).default(20) }),
  z.object({ action: z.literal('remember'), ...mutation, ...fact, key: z.string().trim().min(1).max(200),
    reRemember: z.boolean().default(false) }),
  z.object({ action: z.literal('correct'), ...mutation, ...fact, id: z.string(), expectedVersion: z.number().int().min(1) }),
  z.object({ action: z.literal('forget'), ...mutation, id: z.string(), expectedVersion: z.number().int().min(1) }),
]);
export type MemoryCommand = z.input<typeof MemoryCommandSchema>;
export const MemoryResultSchema = z.object({ memories: z.array(MemoryRecordSchema), notice: z.string().optional(), nextOffset: z.number().optional() });
export type MemoryResult = z.infer<typeof MemoryResultSchema>;
