import { z } from 'zod';

/** Snapshot from the authenticated account, never supplied by a sending agent. */
export const ParticipantIdentitySchema = z.object({
  id: z.uuid(), name: z.string().max(255), handle: z.string().max(30).nullable(),
  avatarUrl: z.string().url().nullable(),
});
export type ParticipantIdentity = z.infer<typeof ParticipantIdentitySchema>;

/** Display attribution only. The execution prompt and its scope stay on the daemon. */
export const AgentHandoffSchema = z.object({
  sender: z.string(), message: z.string(), owner: ParticipantIdentitySchema.optional(),
  sourceConversationId: z.string().optional(),
  continuationOf: z.uuidv7().optional(),
  kind: z.literal('team-request').optional(), approvedBy: ParticipantIdentitySchema.optional(),
});
export type AgentHandoff = z.infer<typeof AgentHandoffSchema>;

const continuationNotice = /^(?:Another agent replied|A request to another agent was cancelled|Another agent could not finish): ("(?:[^"\\]|\\.)*"), request ([\da-f-]+)(?: \(round \d+ of \d+, first request [\da-f-]+\))?\.$/;

/** True for the prompt the daemon writes to hand an agent its reply. The reply has its own card,
 * so people don't need to see it. An authorized next action also has continuationOf and stays visible. */
export function isContinuationNotice(handoff: AgentHandoff | undefined): boolean {
  if (handoff?.sender !== 'Lucidity' || !handoff.continuationOf || handoff.kind || handoff.owner ||
      handoff.approvedBy || handoff.sourceConversationId) return false;
  const notice = continuationNotice.exec(handoff.message);
  if (!notice || notice[2] !== handoff.continuationOf) return false;
  try { return typeof JSON.parse(notice[1]!) === 'string'; } catch { return false; }
}

const agentId = z.string().regex(/^[a-f0-9]{64}$/);
/** A retained image in the sending conversation; never a caller-supplied path or URL. */
export const AgentImageReferenceSchema = z.object({
  requestId: z.uuidv7(), steeringId: z.uuidv7().optional(),
  imageIndex: z.number().int().min(0).max(5),
  caption: z.string().trim().max(500).optional(),
}).strict();
/** Delegated task scope and navigation; cannot override user restrictions or grant extra permissions. */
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

export const AgentExecutionSettingsSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  model: z.string().nullable(),
  effort: z.string().nullable(),
  provenance: z.object({ provider: z.string(), model: z.string(), effort: z.string() }),
});
export type AgentExecutionSettings = z.infer<typeof AgentExecutionSettingsSchema>;

/** Only the first message of a fresh worktree may choose execution settings. */
export const AgentInitialSettingsSchema = z.object({
  provider: z.enum(['claude', 'codex']),
  model: z.string().trim().min(1).max(200).optional(),
  effort: z.string().trim().min(1).max(32).optional(),
}).strict();
export type AgentInitialSettings = z.infer<typeof AgentInitialSettingsSchema>;

export const AgentMessageSchema = z.object({
  sourceId: agentId,
  targetId: agentId,
  message: z.string().trim().min(1).max(6000),
  context: AgentHandoffContextSchema.optional(),
  images: z.array(AgentImageReferenceSchema).min(1).max(6).optional(),
  initialSettings: AgentInitialSettingsSchema.optional(),
  /** Optional follow-up requested at dispatch, never inferred from the worker reply. */
  continuation: z.object({ nextAction: z.string().trim().min(1).max(1500) }).strict().optional(),
  /** The sender says this is a new job and asks to take an idle worker over. Never inferred from wording. */
  assign: z.boolean().optional(),
  /** Daemon-owned admission snapshot, never accepted from send callers. */
  dispatch: z.object({
    at: z.string(),
    /** The finished reply starts a turn for the sender. Absent on messages sent before that existed. */
    delivery: z.literal('turn').optional(),
    /** An `assign` request from a send that may move a worker: not a steer or a reply's follow-up. */
    takeover: z.literal(true).optional(),
    /** The exchange this message belongs to: its first request ID and this message's position. */
    chain: z.object({ id: z.uuidv7(), round: z.number().int().min(1), progressPolicy: z.literal(true).optional() }).optional(),
    owner: ParticipantIdentitySchema.optional(),
    source: z.object({ title: z.string(), conversationId: z.string(), revision: z.string().optional(), branch: z.string().optional(),
      scope: z.object({ repoId: z.string(), workerId: z.uuidv7().optional(), mode: z.enum(['in-place', 'worktree']) }).optional() }),
    target: z.object({ title: z.string(), conversationId: z.string(), revision: z.string() }),
    resolved: AgentExecutionSettingsSchema.nullable(),
  }).optional(),
});
export type AgentMessage = z.infer<typeof AgentMessageSchema>;

export const AgentMessageCommandSchema = z.discriminatedUnion('action', [
  z.object({ action: z.literal('finish-exchange'), sourceId: agentId,
    reason: z.enum(['completed', 'blocked', 'approval']) }).strict(),
  z.object({ action: z.literal('images'), sourceId: agentId,
    requestId: z.uuidv7().optional(), before: z.uuidv7().optional() }).strict(),
  z.object({ action: z.literal('models'), sourceId: agentId, provider: z.enum(['claude', 'codex']) }).strict(),
  z.strictObject({ action: z.literal('rename-worker'), sourceId: agentId, turnToken: z.uuid(),
    workerId: z.uuidv7(), repoId: z.string().min(1).max(300), titleVersion: agentId,
    title: z.string().trim().min(1).max(60) }),
  z.strictObject({ action: z.literal('stop-agent-turn'), sourceId: agentId, turnToken: z.uuid(),
    workerId: z.uuidv7(), repoId: z.string().min(1).max(300), requestId: z.uuidv7(),
    reason: z.string().trim().min(1).max(500).optional() }),
  z.object({ action: z.literal('list'), sourceId: agentId,
    repoId: z.string().min(1).max(300).optional(),
    query: z.string().trim().min(1).max(200).optional(),
    limit: z.number().int().min(1).max(20).default(10),
    offset: z.number().int().min(0).max(10000).default(0) }),
  AgentMessageSchema.omit({ dispatch: true }).extend({ action: z.literal('send'), requestId: z.uuidv7(),
    /** Exactly one of targetId or workerId names the recipient; the daemon checks that and resolves workerId. */
    targetId: agentId.optional(),
    workerId: z.string().uuid().optional(),
    /** Inject into the target's running turn instead of queueing behind it. Without one it queues as usual. */
    steer: z.boolean().optional(),
    /** Start batch mode in the target conversation until its queue empties. */
    batch: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('await'), sourceId: agentId, requestId: z.uuidv7(),
    timeoutMs: z.number().int().min(0).max(50000).default(50000),
    offset: z.number().int().min(0).max(10000000).default(0) }),
  /** Read-only: the messages waiting behind this conversation's running turn. */
  z.object({ action: z.literal('queue'), sourceId: agentId }).strict(),
  z.object({ action: z.literal('read'), sourceId: agentId, requestId: z.uuidv7(),
    offset: z.number().int().min(0).max(10000000).default(0) }),
]);
