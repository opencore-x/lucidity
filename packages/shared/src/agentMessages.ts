import { z } from 'zod';

const agentId = z.string().regex(/^[a-f0-9]{64}$/);
export const AgentMessageSchema = z.object({
  sourceId: agentId,
  targetId: agentId,
  message: z.string().trim().min(1).max(6000),
});
export type AgentMessage = z.infer<typeof AgentMessageSchema>;

export const AgentMessageCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list'), sourceId: agentId,
    repoId: z.string().min(1).max(300).optional(),
    limit: z.number().int().min(1).max(20).default(10),
    offset: z.number().int().min(0).max(10000).default(0) }),
  AgentMessageSchema.extend({ action: z.literal('send'), requestId: z.uuidv7() }),
  z.object({ action: z.literal('await'), sourceId: agentId, requestId: z.uuidv7(),
    timeoutMs: z.number().int().min(0).max(50000).default(50000),
    offset: z.number().int().min(0).max(10000000).default(0) }),
  z.object({ action: z.literal('read'), sourceId: agentId, requestId: z.uuidv7(),
    offset: z.number().int().min(0).max(10000000).default(0) }),
]);
