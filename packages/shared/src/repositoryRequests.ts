import { z } from 'zod';
import { ParticipantIdentitySchema } from './agentMessages.js';
import { RequestImagesSchema, RequestImageManifestSchema } from './requestImages.js';

export const RepositoryDestinationInputSchema = z.object({
  id: z.uuidv7(), projectId: z.uuid(), computerId: z.string().min(1).max(128),
  repoId: z.string().min(1).max(255), enabled: z.boolean(),
}).strict();
export const RepositoryDestinationSchema = RepositoryDestinationInputSchema.extend({
  owner: ParticipantIdentitySchema, projectName: z.string(),
});
export const RepositoryRequestInputSchema = z.object({
  id: z.uuidv7(), destinationId: z.uuidv7(), prompt: z.string().min(1).max(100_000).refine(value => !!value.trim(), 'Write a prompt first.'),
  images: RequestImagesSchema.optional(),
}).strict();
export const RepositoryRequestTargetSchema = z.object({
  workerId: z.uuidv7().optional(), mode: z.enum(['in-place', 'worktree']),
  conversationRevision: z.string().min(1).max(128), expectedBranch: z.string().min(1).max(255),
}).strict().refine(value => value.mode === 'in-place' || !!value.workerId, 'Choose an existing worktree.');
export const RepositoryRequestApprovalSchema = z.object({
  digest: z.string().regex(/^[a-f0-9]{64}$/), target: RepositoryRequestTargetSchema,
  imageProtocol: z.literal(1).optional(),
}).strict();
export const RepositoryRequestSchema = RepositoryRequestInputSchema.omit({ images: true }).extend({
  images: RequestImageManifestSchema.optional(),
  digest: z.string(), status: z.enum(['pending', 'approved', 'delivering', 'queued', 'delivered', 'declined', 'cancelled', 'unavailable']),
  sender: ParticipantIdentitySchema, recipient: ParticipantIdentitySchema,
  repoId: z.string(), projectName: z.string(), computerId: z.string(),
  createdAt: z.string(), target: RepositoryRequestTargetSchema.nullable(),
});
export const RepositoryInboxSchema = z.object({
  requests: z.array(RepositoryRequestSchema), destinations: z.array(RepositoryDestinationSchema),
  projects: z.array(z.object({ id: z.uuid(), name: z.string() })),
});
export type RepositoryDestination = z.infer<typeof RepositoryDestinationSchema>;
export type RepositoryRequest = z.infer<typeof RepositoryRequestSchema>;
export type RepositoryInbox = z.infer<typeof RepositoryInboxSchema>;
export type RepositoryRequestTarget = z.infer<typeof RepositoryRequestTargetSchema>;
export const RepositoryPendingCountSchema = z.object({
  pending: z.number().int().nonnegative(),
  // Optional while desktop/mobile and the API roll out independently.
  repositories: z.array(z.object({ repoId: z.string(), pending: z.number().int().nonnegative() })).optional(),
});
export type RepositoryPendingCount = z.infer<typeof RepositoryPendingCountSchema>;
export const repositoryRequestStatus = {
  pending: 'Awaiting approval', approved: 'Waiting for computer', delivering: 'Adding to queue', queued: 'Queued', delivered: 'Delivered to agent',
  declined: 'Declined', cancelled: 'Cancelled', unavailable: 'Unavailable',
} satisfies Record<RepositoryRequest['status'], string>;
