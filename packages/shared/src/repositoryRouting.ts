import { z } from 'zod';

export const RepositoryCandidateSchema = z
  .object({
    id: z.string().trim().min(1).max(200),
    name: z.string().trim().min(1).max(200),
    metadataRevision: z.string().min(1).max(100),
  })
  .strict();
export type RepositoryCandidate = z.infer<typeof RepositoryCandidateSchema>;

export const REPOSITORY_ROUTING_VERSION = '1';
export const ROUTING_CONSENT_VERSION = '2026-10-24.1';
export const ROUTING_CONSENT_DISCLOSURE = {
  title: 'Allow repository routing?',
  body: 'To choose a repository for an explicit Lucid request, Lucidity sends that comment or message, the task title and description when present, titles of related tasks with confirmed repository choices, and the names of repositories available on your computer to Vercel’s AI Gateway and TypeSafe’s Jev model. Confirmed repository choices may be reused on this computer for the same project. Other messages, notes and journal entries are not sent. You can turn this off from the request’s repository controls. This is separate from Fast AI consent.',
} as const;

export const RepositoryRoutingResultSchema = z.object({
  kind: z.enum([
    'code',
    'general',
    'insufficient',
    'needs_consent',
    'unavailable',
  ]),
  repositoryId: z.string().nullable(),
  method: z.enum([
    'selected',
    'named',
    'linked',
    'association',
    'jev',
    'local',
  ]),
  model: z.string(),
  promptVersion: z.string(),
  routingVersion: z.string(),
  retrievalVersion: z.string(),
  scores: z.record(z.string(), z.number().min(0).max(1)).default({}),
  elapsedMs: z.number().nonnegative(),
  costUsd: z.number().nonnegative().optional(),
});
export type RepositoryRoutingResult = z.infer<
  typeof RepositoryRoutingResultSchema
>;

export const RepositoryRunSchema = z.object({
  decisionId: z.uuid(),
  workerId: z.uuid(),
  runId: z.uuid(),
  repositoryId: z.string(),
  repositoryName: z.string(),
  metadataRevision: z.string(),
  state: z.enum([
    'selected',
    'verifying',
    'working',
    'completed',
    'stopped',
    'failed',
    'corrected',
  ]),
});
export type RepositoryRun = z.infer<typeof RepositoryRunSchema>;

export const InvocationRoutingSchema = z.object({
  computerId: z.uuid(),
  revision: z.number().int().nonnegative(),
  state: z.enum([
    'choosing',
    'needs_consent',
    'needs_repository',
    'general',
    'code',
  ]),
  candidates: z.array(RepositoryCandidateSchema).max(100),
  runs: z.array(RepositoryRunSchema).max(10),
  requestedRepositoryId: z.string().optional(),
  requestedBy: z.enum(['user', 'agent']).optional(),
  pendingDecisionId: z.uuid().optional(),
  decisionStartedAt: z.string().optional(),
  lastCommandId: z.uuid().optional(),
  lastCommandHash: z.string().optional(),
});
export type InvocationRouting = z.infer<typeof InvocationRoutingSchema>;

/** Stored evidence contains identities and bounded reasons, never a conversation transcript. */
export const RepositoryRoutingEventSchema = z.object({
  version: z.literal(1),
  id: z.uuid(),
  decisionId: z.uuid(),
  invocationId: z.uuid(),
  computerId: z.uuid(),
  projectId: z.uuid().nullable(),
  kind: z.enum(['decision', 'correction', 'outcome']),
  candidates: z.array(RepositoryCandidateSchema).max(100),
  selectedRepositoryId: z.string().nullable(),
  previousRepositoryId: z.string().nullable().optional(),
  reporter: z.enum(['router', 'user', 'agent']),
  verification: z.enum(['tentative', 'user_confirmed', 'execution_verified']),
  reason: z.string().max(1000),
  evidence: z.array(z.string().max(500)).max(8),
  outcome: z.enum([
    'selected',
    'unresolved',
    'started',
    'completed',
    'failed',
    'stopped',
    'corrected',
  ]),
  result: RepositoryRoutingResultSchema.optional(),
});
export type RepositoryRoutingEvent = z.infer<
  typeof RepositoryRoutingEventSchema
>;
