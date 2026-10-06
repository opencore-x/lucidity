import { z } from 'zod';

export const SavedChatMessageSchema = z.object({
  id: z.string().min(1), role: z.enum(['user', 'lucid', 'notice']), text: z.string(),
}).passthrough();

export const WorkerWorkspaceSchema = z.object({
  workerId: z.uuidv7(), repoId: z.string().min(1), title: z.string().min(1).max(200),
  brief: z.string().max(8000).default(''),
  workspaceId: z.string(), conversationId: z.string(),
  state: z.enum(['creating', 'ready', 'setup_failed', 'archived']),
  branch: z.string().optional(), baseRef: z.string().optional(), baseSha: z.string().optional(),
  resume: z.string().optional(), error: z.string().optional(),
  createdAt: z.string(), updatedAt: z.string(),
});
export type WorkerWorkspace = z.infer<typeof WorkerWorkspaceSchema>;

export const WorkspaceCommandSchema = z.object({
  action: z.enum(['list', 'create', 'history', 'archive', 'restore', 'import', 'clear-history', 'inspect-run', 'continue-run']),
  requestId: z.uuidv7().optional(), reviewId: z.uuidv7().optional(),
  instruction: z.string().trim().min(1).max(8000).optional(),
  repoId: z.string().min(1).optional(), workerId: z.uuidv7().optional(),
  checkout: z.boolean().optional(), revision: z.string().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  brief: z.string().max(8000).optional(), before: z.string().optional(),
  legacy: z.object({
    messages: z.array(SavedChatMessageSchema).max(10_000), resume: z.string().optional(),
    sessionCheckout: z.boolean().optional(),
  }).optional(),
});
export type WorkspaceCommand = z.infer<typeof WorkspaceCommandSchema>;

export const WorkspaceRunSchema = z.object({
  requestId: z.string(), prompt: z.string(),
  handoff: z.object({ from: z.enum(['claude', 'codex']), to: z.enum(['claude', 'codex']) }).optional(),
  frames: z.array(z.record(z.string(), z.unknown())),
  terminated: z.boolean(),
});
export type WorkspaceRun = z.infer<typeof WorkspaceRunSchema>;
export const RunReviewSchema = z.object({
  requestId: z.uuidv7(), reviewId: z.uuidv7(), inspectedAt: z.string(),
  prompt: z.string(), workspace: z.string().optional(), branch: z.string().optional(),
  changes: z.string(), diff: z.string(), inspectionError: z.string().optional(),
  progress: z.string(), answer: z.string().optional(), evidence: z.string(),
  tools: z.array(z.object({ name: z.string(), phase: z.string(), itemId: z.string().optional(), outcome: z.string().optional() })),
  unresolved: z.array(z.string()),
  continuationId: z.uuidv7(), continuedAt: z.string().optional(), instruction: z.string().optional(),
});
export type RunReview = z.infer<typeof RunReviewSchema>;
export const WorkspaceSnapshotSchema = z.object({
  workers: z.array(WorkerWorkspaceSchema),
  review: RunReviewSchema.optional(),
  checkout: z.object({
    repoId: z.string(), conversationId: z.string(), revision: z.string(),
    resume: z.string().optional(),
  }).optional(),
  runs: z.array(WorkspaceRunSchema).optional(),
  legacyMessages: z.array(SavedChatMessageSchema).optional(),
  nextBefore: z.string().optional(),
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;
