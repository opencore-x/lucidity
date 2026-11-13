import { z } from 'zod';

const agentId = z.string().regex(/^[a-f0-9]{64}$/);
/** Sender-supplied navigation and scope, never authority to perform new actions. */
export const AgentHandoffContextSchema = z.object({
  projectId: z.uuid().optional(),
  taskId: z.uuid().optional(),
  commentIds: z.array(z.uuid()).max(20).optional(),
  baseRevision: z.string().regex(/^[a-f0-9]{7,64}$/i).optional(),
  constraints: z.array(z.string().min(1).max(500)).max(20).optional(),
  outcome: z.string().min(1).max(2000).optional(),
  sources: z.array(z.object({
    href: z.string().min(1).max(2000),
    id: z.string().max(200).optional(),
    revision: z.string().max(200).optional(),
    authority: z.string().min(1).max(100),
    coverage: z.string().max(1000).optional(),
  }).strict()).max(20).optional(),
  coverage: z.string().max(2000).optional(),
}).strict();

export const AgentMessageSchema = z.object({
  sourceId: agentId,
  targetId: agentId,
  message: z.string().trim().min(1).max(6000),
  context: AgentHandoffContextSchema.optional(),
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
