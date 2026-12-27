import { ConversationSearchRequestSchema, ConversationSearchResultSchema } from './conversationSearch.js';
import { WorktreePlanSchema, PlanUpdateSchema } from './worktreePlan.js';
import { z } from 'zod';
import { ActivityRecoverySchema } from './activityRecovery.js';
import { EFFORT_LEVELS } from './constants.js';
import { AgentHandoffSchema } from './agentMessages.js';
import { ChatAttachmentSchema } from './chatAttachments.js';

export const SavedChatMessageSchema = z.object({
  id: z.string().min(1), role: z.enum(['user', 'lucid', 'notice']), text: z.string(),
}).passthrough();

/** How one repository's worktrees are prepared. Stored on the computer and edited from the phone. */
export const RepoSettingsSchema = z.object({
  /** Gitignored files copied from the main checkout into a new worktree. Wildcards in the file name only. */
  copy: z.array(z.string().trim().min(1).max(300)).max(50).default([]),
  /** Shell command run in a new worktree once those files are in place. */
  setup: z.string().trim().max(2000).optional(),
  /** Remote branch new worktrees start from, e.g. `origin/main`. Unset uses the remote default. */
  baseRef: z.string().trim().max(200).optional(),
  /** Shell command run in a worktree just before it is archived. A failure stops the archive. */
  archiveScript: z.string().trim().max(2000).optional(),
  /** Archive a worktree once the pull request for its branch has merged. */
  archiveOnMerge: z.boolean().optional(),
  /** Delete the local branch when a worktree is archived. Restore brings it back from the snapshot. */
  deleteBranchOnArchive: z.boolean().optional(),
});
/** Where a repository lives on the computer, and what its copy list matches there right now. */
export const RepoPlacesSchema = z.object({
  root: z.string(), worktrees: z.string(), copyMatches: z.array(z.string()),
});
export type RepoPlaces = z.infer<typeof RepoPlacesSchema>;
export type RepoSettings = z.infer<typeof RepoSettingsSchema>;

export const ConversationSourceSchema = z.object({
  version: z.literal(1),
  conversationId: z.string().min(1).max(1000),
  messageId: z.string().min(1).max(300),
  requestId: z.string().min(1).max(300).optional(),
  kind: z.enum(['prompt', 'reply', 'steering', 'legacy']),
  revision: z.string().regex(/^[a-f0-9]{64}$/),
  recordedAt: z.iso.datetime().optional(),
});
export type ConversationSource = z.infer<typeof ConversationSourceSchema>;
export const ConversationSourceResultSchema = z.discriminatedUnion('status', [
  z.object({ status: z.literal('available'), source: ConversationSourceSchema,
    role: z.enum(['user', 'assistant']), text: z.string(), outcome: z.string().optional() }),
  z.object({ status: z.enum(['unavailable', 'changed']), message: z.string() }),
]);
export type ConversationSourceResult = z.infer<typeof ConversationSourceResultSchema>;

export const ConversationOverviewContentSchema = z.object({
  title: z.string().trim().min(1).max(100),
  summary: z.string().trim().min(1).max(700),
  /** Oldest topic first. Related refinements belong in the same topic. */
  topics: z.array(z.object({
    title: z.string().trim().min(1).max(100),
    summary: z.string().trim().min(1).max(500),
    decisions: z.array(z.string().trim().min(1).max(300)).max(5),
    /** Absent on older summaries until rebuilt from the saved conversation. */
    id: z.string().optional(),
    mergedFrom: z.array(z.string()).optional(),
    sources: z.array(ConversationSourceSchema).max(8).optional(),
    decisionSources: z.array(z.array(ConversationSourceSchema).max(4)).max(5).optional(),
    /** Explicit completion reports, aligned with decisions. Missing/empty means no completion claim. */
    decisionCompletionSources: z.array(z.array(ConversationSourceSchema).max(4)).max(5).optional(),
    firstRecordedAt: z.iso.datetime().optional(),
    lastRecordedAt: z.iso.datetime().optional(),
  })).min(1).max(12),
});
export const ConversationOverviewSchema = ConversationOverviewContentSchema.extend({ updatedAt: z.string(), sourceVersion: z.literal(1).optional() });
export type ConversationOverview = z.infer<typeof ConversationOverviewSchema>;
export const ConversationOverviewStateSchema = z.object({
  status: z.enum(['empty', 'updating', 'ready', 'error']),
  overview: ConversationOverviewSchema.optional(),
  recovery: ActivityRecoverySchema.optional(),
  plan: WorktreePlanSchema.nullable().optional(),
});
export type ConversationOverviewState = z.infer<typeof ConversationOverviewStateSchema>;

/** Explicit choices for one coding conversation, kept separate for each provider. */
export const WorkspaceModelPreferencesSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  model: z.string().trim().min(1).max(200),
  effort: z.enum(EFFORT_LEVELS),
});
export type WorkspaceModelPreferences = z.infer<typeof WorkspaceModelPreferencesSchema>;

const SelectableMode = z.enum(['orchestrator', 'direct']);
export const WorkspaceOrchestrationSchema = z.object({
  repoId: z.string().min(1), workerId: z.uuidv7().optional(),
  mode: z.enum(['orchestrator', 'direct', 'worker']),
  /** A worker without a parent worker ID belongs to Main. */
  parentWorkerId: z.uuidv7().optional(),
  /** The first human send in this repository will settle the default. */
  pending: z.boolean().optional(),
});
export type WorkspaceOrchestration = z.infer<typeof WorkspaceOrchestrationSchema>;

export const WorkerWorkspaceSchema = z.object({
  workerId: z.uuidv7(), repoId: z.string().min(1), title: z.string().min(1).max(200),
  /** Stable compact label, independent of the descriptive title. Older daemons omit it. */
  shortName: z.string().regex(/^Worktree [1-9]\d*$/).optional(),
  brief: z.string().max(8000).default(''),
  workspaceId: z.string(), conversationId: z.string(),
  state: z.enum(['creating', 'ready', 'setup_failed', 'archived']),
  branch: z.string().optional(), baseRef: z.string().optional(), baseSha: z.string().optional(),
  resume: z.string().optional(), error: z.string().optional(),
  /** The computer verified that this worktree has no saved conversation or provider session. */
  historyEmpty: z.literal(true).optional(),
  /** The setup command's progress on a ready worktree. A failure's output is in `error`. */
  setup: z.enum(['running', 'failed']).optional(),
  /** First of the ten ports reserved for this worktree's servers. */
  port: z.number().int().min(1024).max(65525).optional(),
  createdAt: z.string(), updatedAt: z.string(),
  overview: ConversationOverviewSchema.optional(),
});
export type WorkerWorkspace = z.infer<typeof WorkerWorkspaceSchema>;

export const DESKTOP_NAVIGATION_REPO_LIMIT = 256;
export const DesktopNavigationSchema = z.object({
  computerId: z.string().min(1).max(128),
  openRepos: z.array(z.string().min(1).max(300)).max(DESKTOP_NAVIGATION_REPO_LIMIT),
});

export const WorkspaceCommandSchema = z.object({
  action: z.enum(['list', 'create', 'create-role', 'rename', 'refresh-title', 'history', 'archive', 'restore', 'import', 'clear-history', 'inspect-run', 'continue-run', 'set-orchestration-mode',
    'settings', 'save-settings', 'setup', 'delete', 'overview', 'plan-update', 'overview-source', 'message-source', 'model-settings', 'save-model-settings', 'message-image', 'pasted-text', 'delivery-status', 'conversation-search']),
  conversationSearch: ConversationSearchRequestSchema.optional(),
  planUpdate: PlanUpdateSchema.optional(),
  source: ConversationSourceSchema.optional(),
  messageId: z.string().min(1).max(400).optional(),
  /** Retry a failed overview without discarding the last saved one. */
  retry: z.boolean().optional(),
  fileIndex: z.number().int().min(0).max(5).optional(),
  textOffset: z.number().int().min(0).max(10_485_760).optional(),
  textLimit: z.number().int().min(1).max(32_000).optional(),
  imageIndex: z.number().int().min(0).max(5).optional(), steeringId: z.string().optional(),
  requestId: z.uuidv7().optional(), reviewId: z.uuidv7().optional(),
  instruction: z.string().trim().min(1).max(8000).optional(),
  repoId: z.string().min(1).optional(), workerId: z.uuidv7().optional(),
  checkout: z.boolean().optional(), revision: z.string().optional(),
  title: z.string().trim().min(1).max(200).optional(),
  brief: z.string().max(8000).optional(), before: z.string().optional(),
  /** History navigation only: remember an explicitly opened Main conversation. */
  open: z.boolean().optional(),
  /** List navigation only: publish the desktop sidebar's open repositories. */
  desktopNavigation: DesktopNavigationSchema.optional(),
  settings: RepoSettingsSchema.optional(),
  provider: z.enum(['claude', 'codex']).optional(),
  modelPreferences: WorkspaceModelPreferencesSchema.optional(),
  orchestrationMode: SelectableMode.optional(),
  /** `create-role` only: attach the new worktree as a Worker of this Orchestrator. No worker ID means Main. */
  orchestrationParent: z.object({ workerId: z.uuidv7().optional(), revision: z.string().min(1).max(200) }).optional(),
  /** `delete` only: go ahead even though the worktree holds work that is not in the base branch. */
  force: z.boolean().optional(),
  legacy: z.object({
    messages: z.array(SavedChatMessageSchema).max(10_000), resume: z.string().optional(),
    sessionCheckout: z.boolean().optional(),
  }).optional(),
}).superRefine((command, ctx) => {
  if (command.action === 'create-role' && (!command.repoId || !command.workerId ||
      (command.orchestrationParent ? command.orchestrationMode !== undefined : command.orchestrationMode !== 'orchestrator')))
    ctx.addIssue({ code: 'custom', path: ['orchestrationParent'], message: 'Create an Orchestrator, or a Worker for one Orchestrator.' });
  if (command.orchestrationParent && command.action !== 'create-role')
    ctx.addIssue({ code: 'custom', path: ['orchestrationParent'], message: 'Only a new worktree can be attached to an Orchestrator.' });
  if (command.action === 'conversation-search' &&
      (!command.conversationSearch || !command.revision || !command.repoId || Boolean(command.checkout) === Boolean(command.workerId)))
    ctx.addIssue({ code: 'custom', path: ['conversationSearch'], message: 'Search requires one conversation, its revision, and a query.' });
});
export type WorkspaceCommand = z.infer<typeof WorkspaceCommandSchema>;

/** Work an archived worktree still holds that is neither in the repository's base branch nor pushed. */
export const UnmergedWorkSchema = z.object({
  commits: z.number().int().min(0),
  /** The archive snapshot holds files that were never committed. */
  uncommitted: z.boolean(),
});
export type UnmergedWork = z.infer<typeof UnmergedWorkSchema>;

export const WorkspaceRunSchema = z.object({
  requestId: z.string(), prompt: z.string(),
  /** A saved linked reply displayed in the sender's transcript without running a turn. */
  linkedCompletion: z.object({ handoffId: z.uuidv7() }).optional(),
  replyTo: ConversationSourceSchema.optional(),
  agentHandoff: AgentHandoffSchema.optional(),
  fileNames: z.array(z.string().min(1).max(180)).max(6).optional(),
  imageCount: z.number().int().min(0).max(6).optional(), imageOnly: z.boolean().optional(),
  imageNames: z.array(z.string().min(1).max(255).nullable()).max(6).optional(),
  /** The person's attachments for this run; agent deliveries are `attachment` frames in `frames`. */
  attachments: z.array(ChatAttachmentSchema).max(12).optional(),
  steering: z.array(z.object({ id: z.string(), prompt: z.string(),
    agentHandoff: AgentHandoffSchema.optional(),
    /** Readable with the parent run's requestId. */
    attachments: z.array(ChatAttachmentSchema).max(12).optional(),
    imageCount: z.number().int().min(0).max(6).optional(), imageOnly: z.boolean().optional(),
    imageNames: z.array(z.string().min(1).max(255).nullable()).max(6).optional(),
    /** Last output frame when the provider accepted this instruction. */
    afterSeq: z.number().int().min(0).optional(),
  })).optional(),
  /** A reviewed continuation was durably accepted; the original is not replayable. */
  reviewedContinuationId: z.uuidv7().optional(),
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
/** Durable receipt for a requested worktree lifetime change. */
export const WorktreeOperationSchema = z.object({
  id: z.string().uuid(), repoId: z.string(), workerId: z.uuidv7(), title: z.string(),
  action: z.enum(['archive', 'delete']),
  state: z.enum(['waiting', 'running', 'done', 'blocked', 'failed']),
  message: z.string(), updatedAt: z.string(),
});
export type WorktreeOperation = z.infer<typeof WorktreeOperationSchema>;
export const WorktreeLifecycleRequestSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('list') }),
  z.object({ action: z.literal('create'), repoId: z.string().min(1).max(300), workerId: z.uuidv7(),
    title: z.string().trim().min(1).max(120).optional() }),
  z.object({ action: z.enum(['archive', 'delete']), id: z.string().uuid(),
    repoId: z.string().min(1), workerId: z.uuidv7(),
    /** Only after the owner explicitly approves discarding the reported unmerged work. */
    force: z.boolean().optional(),
  }),
]);
export type WorktreeLifecycleRequest = z.infer<typeof WorktreeLifecycleRequestSchema>;

export const WorkspaceSnapshotSchema = z.object({
  orchestration: z.array(WorkspaceOrchestrationSchema).optional(),
  continuationProvider: z.enum(['claude', 'codex']).optional(),
  /** Present only for complete lists, never history or other partial replies. */
  scope: z.object({ repoIds: z.array(z.string()), revision: z.number().int().nonnegative() }).optional(),
  /** Published Main revisions let clients invalidate an open Find on clear. */
  checkoutRevisions: z.array(z.object({ repoId: z.string(), revision: z.string() })).optional(),
  /** Main conversations opened on a client or containing saved work. List replies only. */
  openedCheckouts: z.array(z.string()).optional(),
  /** The newest automation result in each chat, so an open one knows to read its history again. */
  automationPosts: z.array(z.object({ repoId: z.string(), workerId: z.string().optional(), runId: z.string() })).optional(),
  /** Last published desktop sidebar for this paired computer. Full lists only. */
  desktopOpenRepos: DesktopNavigationSchema.shape.openRepos.optional(),
  operations: z.array(WorktreeOperationSchema).optional(),
  modelPreferences: WorkspaceModelPreferencesSchema.nullable().optional(),
  workers: z.array(WorkerWorkspaceSchema),
  planRevisions: z.array(z.object({ repoId: z.string(), workerId: z.string().optional(), revision: z.number().int().nonnegative() })).optional(),
  plan: WorktreePlanSchema.nullable().optional(),
  overviewState: ConversationOverviewStateSchema.optional(),
  sourceResult: ConversationSourceResultSchema.optional(),
  review: RunReviewSchema.optional(),
  checkout: z.object({
    repoId: z.string(), conversationId: z.string(), revision: z.string(),
    resume: z.string().optional(),
  }).optional(),
  runs: z.array(WorkspaceRunSchema).optional(),
  conversationSearch: ConversationSearchResultSchema.optional(),
  delivery: z.object({ requestId: z.uuidv7(), state: z.enum(['accepted', 'missing', 'unavailable']), revision: z.string(),
    requestDigest: z.string().regex(/^[a-f0-9]{64}$/).optional() }).optional(),
  pastedText: z.object({ text: z.string().max(32_000), nextOffset: z.number().int().min(0).optional() }).optional(),
  messageImage: z.string().max(5_000_100).optional(),
  legacyMessages: z.array(SavedChatMessageSchema).optional(),
  nextBefore: z.string().optional(),
  settings: RepoSettingsSchema.optional(),
  places: RepoPlacesSchema.optional(),
  /** A `delete` that was not carried out: what would be lost. Sending it again with `force` deletes. */
  unmerged: UnmergedWorkSchema.optional(),
});
export type WorkspaceSnapshot = z.infer<typeof WorkspaceSnapshotSchema>;

/** Error code for a worktree that is archiving, restoring or still setting up. It is a lifecycle
 * state, not a failure, so background reads that hit it are dropped rather than shown. */
export const WORKTREE_UNAVAILABLE_CODE = 'worktree_unavailable';
