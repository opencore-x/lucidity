import { SeparateTurnReasonSchema } from '../queued-turn.js';
import { ConnectionHealthSchema } from '../connectionHealth.js';
import { ModelLoadoutsSchema } from '../modelLoadouts.js';
import { ProviderAccountCommandSchema, ProviderAccountsViewSchema } from '../providerAccounts.js';
import { FileUploadIdSchema, FileUploadCommandSchema, FileUploadReceiptSchema, FileUploadMetadataSchema } from '../fileUploads.js';
import { AgentMessageSchema } from '../agentMessages.js';
import { RepositoryRequestSchema } from '../repositoryRequests.js';
import { HarnessFileSchema, FILE_MAX_COUNT } from '../files.js';
import {
  VIDEO_MAX_CLIPS,
  VideoIdSchema,
  VideoUploadCommandSchema,
  VideoUploadReceiptSchema,
} from '../videos.js';
import { ArtifactSchema } from '../artifacts.js';
import { AttachmentDeleteCommandSchema, AttachmentReadCommandSchema, AttachmentReadResultSchema, ChatAttachmentSchema } from '../chatAttachments.js';
import { DecisionSetSchema } from '../decisions.js';
import { z } from 'zod';
import { AccountUsageQuerySchema, AccountUsageResultSchema } from '../accountUsage.js';
import { AiUsageSchema } from '../aiUsage.js';
import { PROVIDER_ERROR_DETAIL_MAX, PROVIDER_ERROR_KINDS } from '../providerErrors.js';
import { ConversationSourceSchema, WorkspaceCommandSchema, WorkspaceModelPreferencesSchema, WorkspaceSnapshotSchema } from '../workspaces.js';
import { WorkspaceIOCommandSchema } from '../workspaceIO.js';
import { RecallCommandSchema, RecallResponseSchema } from '../recall.js';
import {
  VoiceCaptureAudioSchema,
  VoiceCaptureReceiptSchema,
} from '../voiceCapture.js';
import {
  ComputerSpeechSchema,
  SpeechAudioSchema,
  SpeechModelIdSchema,
  SpeechTranscriptSchema,
} from '../speech.js';
import {
  AutomationCommandSchema,
  AutomationSnapshotSchema,
} from '../automations.js';
import { DayPlanningContextSchema } from '../dayPlanning.js';
import { ProjectPlanningContextSchema } from '../projectCapture.js';
import { validatedCardSegments } from '../cardStatement.js';
import {
  SENDER_KINDS,
  HARNESS_REQUEST_KINDS,
  APPROVAL_DECISIONS,
  WORKSPACE_MODES,
  EFFORT_LEVELS,
  DELIVERY_CHANNELS,
  AGENT_MODES,
} from '../constants.js';

/**
 * The Lucid harness wire contract (M6). One shape that every transport speaks:
 * phone → hosted room → local daemon (free) or hosted executor (Pro). The room
 * is transport-only; it never inspects payloads. Both the buffered
 * (request/response) and streaming (SSE) forms are defined here so the same
 * envelope works regardless of how a reply is delivered.
 */

// ---- Requests (phone → room → engine) -------------------------------------

// Fields shared by every request, whatever the kind. `id` correlates the reply
// (or stream) back to the caller so one socket can multiplex concurrent turns;
// `stream` opts into SSE token streaming instead of a single buffered reply.
const HarnessRequestBase = z.object({
  id: z.uuidv7(),
  senderKind: z.enum(SENDER_KINDS).default('human'),
  stream: z.boolean().optional(),
});

// A photo attached to an ask/code message or steering input, sent inline through
// the (opaque) room, then handed to the model as a content block. Capped hard: the
// room buffers each frame in memory for replay, so an unbounded payload is a memory
// risk. The phone downscales well under these ceilings (≈1568px long edge, JPEG)
// before sending; these are the safety ceiling, not the target. Media types are the
// four Anthropic vision accepts.
export const HarnessImageSchema = z.object({
  /** Display only; never interpreted as a computer path. */
  name: z.string().min(1).max(255).optional(),
  mediaType: z.enum(['image/jpeg', 'image/png', 'image/gif', 'image/webp']),
  /** Raw base64 (no `data:` prefix). ~5M chars ≈ 3.7MB decoded, above any downscaled photo. */
  dataBase64: z.string().min(1).max(5_000_000),
});

// At most a handful per turn — keeps the worst-case replay-buffer footprint bounded.
const harnessImagesField = z.array(HarnessImageSchema).max(6).optional();

/**
 * Carries a conversation over to the other provider, for when its own provider has run out of
 * allowance or the user switches. The provider sessions can't share memory, so the new one gets
 * the conversation as the phone shows it. Only read on a turn with no `resume`.
 */
export const ProviderHandoffSchema = z.object({
  from: z.enum(['claude', 'codex']),
  /** Oldest first, already trimmed by the phone to its most recent part. */
  transcript: z.string().min(1).max(120_000),
});
export type ProviderHandoff = z.infer<typeof ProviderHandoffSchema>;

export const AgentProviderSchema = z.enum(['claude', 'codex']);
/** Start a new session on this provider instead of the configured default. Ignored with `resume`. */
const providerField = AgentProviderSchema.optional();

// One-shot question to Lucid ("Ask Lucid"). The only kind that carries free text.
export const AskRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('ask'),
  prompt: z.string().min(1).max(8000),
  /** Feature-gated, tool-free project interpretation; never resumes a chat session. */
  projectPlan: ProjectPlanningContextSchema.optional(),
  dayPlan: DayPlanningContextSchema.optional(),
  /** Photos attached to the question (vision). Optional; absent on a text-only ask. */
  images: harnessImagesField,
  /** Prepared vision inputs uploaded before Send, resolved and retained on acceptance. */
  uploadedImages: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
  /** Documents and clips. Accepted only when the computer's chat agent gives Ask file tools; otherwise refused before acceptance. */
  uploadedFiles: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
  videos: z.array(VideoIdSchema).max(VIDEO_MAX_CLIPS).optional(),
  /** Claude Code session id to continue (conversation continuity via --resume). */
  resume: z.string().optional(),
  provider: providerField,
  /**
   * Model and effort for this conversation, honoured only on its own provider. Feature-gated by
   * ask-models; a computer without it ignores the field and answers with its chat default.
   */
  modelPreferences: WorkspaceModelPreferencesSchema.optional(),
  handoff: ProviderHandoffSchema.optional(),
  /** Daemon-owned durable queue; feature-gated by turn-queue. */
  queue: z.boolean().optional(),
  afterRequestId: z.uuidv7().optional(),
});

// Today's briefing. The engine derives the content from the user's tasks, so no
// input beyond the envelope is needed.
export const BriefingRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('briefing'),
});

// Read Lucid's agent journal (past runs it logged). Cursor-paginated newest
// first; `before` is an ISO timestamp echoed from a prior page's `nextBefore`.
export const JournalRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('journal'),
  limit: z.number().int().positive().max(100).optional(),
  before: z.string().optional(),
});

// Drive Claude Code in a repo on the user's machine (M7). `repoId` is resolved
// server-side through the daemon's allowlist to an absolute path — the phone
// never sends a filesystem path.
export const CodeRequestSchema = HarnessRequestBase.extend({
  agentMessage: AgentMessageSchema.optional(),
  /** Daemon-owned link from a queued continuation to the original handoff. */
  agentContinuationOf: z.uuidv7().optional(),
  /** Revalidated against server approval immediately before execution. */
  teamRequest: RepositoryRequestSchema.optional(),
  /** Set only by the paired computer's scheduled task dispatcher. */
  scheduledTaskId: z.uuidv7().optional(),
  /** Original message resolved by the daemon within this conversation. */
  replyTo: ConversationSourceSchema.optional(),
  recoveryOf: z.uuidv7().optional(),
  recoveryReviewId: z.uuidv7().optional(),
  kind: z.literal('code'),
  /** Explicit opt-in for this turn only, bound to the selected provider and model. */
  fastMode: z.strictObject({
    provider: AgentProviderSchema,
    model: z.string().min(1).max(256).regex(/^\S+$/),
  }).optional(),
  files: z.array(HarnessFileSchema).max(FILE_MAX_COUNT).optional(),
  uploadedFiles: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
  /** Prepared vision inputs uploaded before Send, resolved and retained on acceptance. */
  uploadedImages: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
  videos: z.array(VideoIdSchema).max(VIDEO_MAX_CLIPS).optional(),
  repoId: z.string().min(1),
  prompt: z.string().min(1).max(8000),
  /** Photos attached to the request (e.g. a screenshot of the bug). Optional. */
  images: harnessImagesField,
  imageOnly: z.boolean().optional(),
  /** Claude Code session id to continue — threads both the conversation (--resume)
   *  and the files (re-attach the session's lucid/<repoId> branch) across turns. */
  resume: z.string().optional(),
  provider: providerField,
  /** Also keeps the workspace as it is, where a turn without `resume` would start it fresh. */
  handoff: ProviderHandoffSchema.optional(),
  queue: z.boolean().optional(),
  afterRequestId: z.uuidv7().optional(),
  /** The worktree this turn belongs to. The daemon runs it in that worktree's own folder and
   *  branch, on its own lane. Absent → the repository's main session. */
  workerId: z.uuidv7().optional(),
  /** Where to do the work (#121). Absent → 'worktree', so a daemon on this schema
   *  still understands a phone that predates the mode picker. The daemon rejects
   *  'in-place' when its config sets `allowInPlace: false`. */
  mode: z.enum(WORKSPACE_MODES).optional(),
  /** The branch the phone believes is checked out, for an `in-place` turn (#121). The phone's
   *  repo list is a cache — the user can `git checkout` on the Mac between its last refresh
   *  and this turn — so the daemon rejects the turn when reality disagrees, rather than
   *  committing onto a branch nobody was shown. Absent → no check. */
  expectedBranch: z.string().optional(),
  expectedConversationRevision: z.string().optional(),
}).refine(request => (request.images?.length ?? 0) + (request.uploadedImages?.length ?? 0) + (request.files?.length ?? 0) + (request.uploadedFiles?.length ?? 0) <= FILE_MAX_COUNT, {
  message: 'Attach up to six files, photos, or video previews in one message.',
});

// List the repos this daemon will code in (its allowlist ids) — powers the phone's repo picker.
export const RepoListRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('repos'),
});

// List the open GitHub PRs for a repo (the Code tab's PR chip + repo-wide list). The daemon
// resolves them via the `gh` CLI on the Mac (the phone can't) and reports the session's own
// branch so the phone can pick out "this session's" PR. `mode` decides which branch that is.
export const ListPrsRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('prs'),
  repoId: z.string().min(1),
  mode: z.enum(WORKSPACE_MODES).optional(),
});

// Clone a new repo from the phone (#78). The phone sends a git URL — never a path;
// the daemon clones into its configured workspaceRoot and it becomes pickable.
export const CloneRepoRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('clone'),
  url: z.string().min(1).max(2000),
});

// Desktop clone into the person's own repository folders. `plan` only previews the destination;
// `root` must be one of the computer's repository folders and is needed only when no folder matches the owner.
export const CloneRepositoryRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('clone-repository'),
  source: z.string().trim().min(1).max(2000),
  root: z.string().min(1).max(4096).optional(),
  plan: z.boolean().optional(),
});
export const ClonePlanSchema = z.object({
  url: z.string(),
  name: z.string(),
  owner: z.string().optional(),
  roots: z.array(z.string()),
  root: z.string().optional(),
  destination: z.string().optional(),
  repoId: z.string().optional(),
});
export type ClonePlan = z.infer<typeof ClonePlanSchema>;

// Stop an in-flight request (the phone's stop button). `targetId` is the original
// request's `id`; the daemon aborts its executor run and replies with a
// `cancelled` stream event correlated to that same id.
export const CancelRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('cancel'),
  targetId: z.uuidv7(),
});

// Re-fetch an interrupted turn from the daemon's durable turn log (#…). `targetId` is
// the ORIGINAL turn's id; the daemon replays every logged frame after `sinceSeq` UNDER
// that same id (not this request's `id`), so the phone routes them to the existing turn
// and de-dups by the frame's `seq`. A pull replays already-produced output — it never
// re-runs the turn — so it is safe even for a `code` turn (no duplicate edits). The
// daemon serves live frames past the log's end automatically when the turn is still
// in-flight, and settles a dead turn (subprocess gone) with a synthesized terminal.
export const PullRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('pull'),
  targetId: z.uuidv7(),
  /** Highest `seq` the phone already has for this turn; the daemon streams only frames
   *  after it. 0 (or absent) → replay from the start. */
  sinceSeq: z.number().int().nonnegative().default(0),
});

// ---- Connection incident (flight recorder #314) ---------------------------

// One transition in a turn's phone-side lifeline. `state`/`detail` are free strings so a
// newer phone's states parse on an older daemon without a schema bump.
export const IncidentTransitionSchema = z.object({
  at: z.number(),
  state: z.string(),
  detail: z.string().optional(),
});

// The phone's durable per-message record for one turn — the phone half of an incident
// bundle. Keyed by `requestId`, which is what joins it to the daemon's turn log. Kept
// deliberately permissive: the daemon reads only a handful of fields to classify the
// failure and must tolerate a phone that's ahead of (or behind) its own schema.
export const IncidentTurnSchema = z.object({
  requestId: z.string(),
  kind: z.string(),
  startedAt: z.number(),
  updatedAt: z.number().optional(),
  endedAt: z.number().optional(),
  state: z.string(),
  /** How the first send left the phone; `outbox` (esp. with `staleSend`) is an
   *  outbound-loss tell when the daemon's turn log has no record of the id. */
  transport: z.enum(['socket', 'outbox']).optional(),
  staleSend: z.boolean().optional(),
  sessionReset: z.boolean().optional(),
  retried: z.boolean().optional(),
  pulled: z.boolean().optional(),
  frames: z.number().optional(),
  /** The phone's highest processed daemon `seq` — compared to the turn log's `maxSeq`. */
  seq: z.number().optional(),
  /** The Claude session id the phone sent as `resume`, and the one the reply came back on.
   *  A mismatch is a SESSION_SWAP (the thread's memory silently changed). Present only once
   *  the phone records them; the detector stays silent otherwise. */
  resume: z.string().optional(),
  sessionId: z.string().optional(),
  transitions: z.array(IncidentTransitionSchema).max(64).optional(),
});

// A snapshot of the phone socket's internals at incident time — the subset the daemon's
// invariant detectors read (a mirror of the mobile RoomSnapshot). All optional so a partial
// or older phone still produces a usable bundle.
export const IncidentSnapshotSchema = z.object({
  status: z.string().optional(),
  daemonConnected: z.boolean().optional(),
  keepalivesSinceProof: z.number().optional(),
  pongsSeen: z.number().optional(),
  lastInboundAt: z.number().nullable().optional(),
  longestInboundGapMs: z.number().optional(),
  url: z.string().optional(),
});

// One connection-lifecycle event from the phone's diag ring (its `RoomDiagEvent`).
export const IncidentDiagEventSchema = z.object({
  at: z.number(),
  kind: z.string(),
  detail: z.string().optional(),
  requestId: z.string().optional(),
});

// Phone → daemon: ship the flight recorder's ledger to the Mac so the daemon can join it
// against its turn log and write a correlated incident bundle (#314). One-shot; the daemon
// replies with an `incident` ack carrying the written bundle's path + the class it found.
export const IncidentReportRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('incident'),
  ledger: z.array(IncidentTurnSchema).max(200),
  /** The turn the phone (or a detector) flagged, so the bundle's summary leads with it.
   *  Absent → the daemon picks the most severe non-delivered turn. */
  focusRequestId: z.string().optional(),
  /** Why the incident was raised — a manual tap, or a named detector. */
  reason: z.string().max(500).optional(),
  /** The phone socket's live internals — feeds the session-wide invariant detectors
   *  (WRONG_ROOM, STALE_LIVE_SOCKET, HALF_OPEN). */
  snapshot: IncidentSnapshotSchema.optional(),
  /** The tail of the phone's diag ring — feeds SUSPEND_GAP and enriches the timeline. */
  diag: z.array(IncidentDiagEventSchema).max(400).optional(),
  /** The phone's stutter-meter reading (frame times, redraw counts, time in history work). */
  perf: z.record(z.string(), z.unknown()).optional(),
});

// ---- Voice diagnostics (Kokoro TTS drop/pause capture) --------------------

// One sentence's trip through the pipeline: the text that was synthesized and how the synth went.
// `synthOk` false = `forward()` failed (a silently-skipped sentence); a missing `durationMs` means
// no audio was produced for it.
export const VoiceDiagChunkSchema = z.object({
  index: z.number().int(),
  text: z.string(),
  synthOk: z.boolean(),
  synthMs: z.number().optional(),
  durationMs: z.number().optional(),
  retried: z.boolean().optional(),
});

// Phone → daemon: a per-utterance capture of the TTS pipeline so a Claude session can localize
// where Kokoro loses words / collapses pauses (voice diagnostics). Carries every stage transform —
// the raw markdown, the `toSpeakable()` output it actually spoke, the sentence split, per-chunk
// synth outcome — plus the concatenated audio (written as a base64 WAV beside the JSON). Deliberate
// and low-volume (a Speak & Diagnose tap), never automatic. One-shot; the daemon writes it under
// `~/.lucidity/voice-diag` and acks with the path.
export const VoiceDiagReportRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('voice-diag'),
  /** Which path spoke it — the long-press "Speak" menu or an auto-spoken voice turn. */
  path: z.enum(['long-press', 'auto-reply']),
  voice: z.string(),
  rate: z.number().optional(),
  device: z.string().optional(),
  raw: z.string().max(100_000),
  speakable: z.string().max(100_000),
  chunks: z.array(VoiceDiagChunkSchema).max(200),
  /** 24kHz mono WAV of the concatenated synthesized audio, base64 (no `data:` prefix). Capped for
   *  the room's replay buffer; a long reply is a few hundred KB. Absent if nothing synthesized. */
  wavBase64: z.string().max(8_000_000).optional(),
});

// ---- Daemon config (Daemon Settings) --------------------------------------

// 24h HH:MM. The daemon re-validates on write; this is the wire-level shape guard.
const timeString = z
  .string()
  .regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'expected 24h HH:MM');

// The capability dial the phone can flip (GitHub #98). `connected` is reserved and not
// editable, so it's absent from the patch; the view reports it read-only.
export const DaemonCapabilitiesPatchSchema = z
  .object({ tasks: z.boolean(), memory: z.boolean(), automations: z.boolean() })
  .partial();

// One thing the computer uses AI for. `provider` is null where each automation picks its own.
export const ProviderRoleSchema = z.object({
  id: z.string(),
  label: z.string(),
  provider: z.enum(['claude', 'codex']).nullable(),
  // Set when the last run left its usual provider, which is `from`.
  fallback: z
    .object({
      from: z.enum(['claude', 'codex']),
      reason: z.enum(['login', 'allowance']),
      at: z.string(),
    })
    .optional(),
});
export type ProviderRole = z.infer<typeof ProviderRoleSchema>;

// The daemon's config as shown to the phone — every displayable field, with secrets
// (`apiKey`, `oauthToken`) redacted to a presence boolean. Read-only fields (paths,
// repo allowlist, apiUrl) are included so the screen can surface the whole config.
/** What the user chose as the default for one provider. Omitted parts follow the catalog: the latest Sonnet or Sol at high effort. */
export const ProviderModelDefaultSchema = z.object({
  model: z.string().trim().min(1).max(200).optional(),
  effort: z.enum(EFFORT_LEVELS).optional(),
});
export const ModelDefaultsSchema = z.object({
  claude: ProviderModelDefaultSchema.optional(),
  codex: ProviderModelDefaultSchema.optional(),
});
export type ModelDefaults = z.infer<typeof ModelDefaultsSchema>;

export const DaemonConfigViewSchema = z.object({
  sttModel: SpeechModelIdSchema.optional(),
  speech: ComputerSpeechSchema.optional(),
  // Editable, applied live. Two role-scoped model/effort pairs: `chat*` drives the
  // real-time turns a human waits on (Ask Lucid + voice), tuned for latency; `code*`
  // drives repo coding turns and the batch jobs (briefing/weekly/attention), tuned
  // for depth. See the daemon's config for how each pair is routed.
  chatProvider: z.enum(['claude', 'codex']).optional(),
  codeProvider: z.enum(['claude', 'codex']).optional(),
  // Both absent on a daemon that predates them, which also hides the phone's controls.
  backgroundFallback: z.boolean().optional(),
  providerRoles: z.array(ProviderRoleSchema).optional(),
  chatModel: z.string(),
  chatEffort: z.enum(EFFORT_LEVELS),
  codeModel: z.string(),
  codeEffort: z.enum(EFFORT_LEVELS),
  modelDefaults: ModelDefaultsSchema.optional(),
  modelLoadouts: ModelLoadoutsSchema.optional(),
  reflect: z.boolean(),
  allowInPlace: z.boolean(),
  // Editable, applied on daemon restart
  briefingTime: z.string(),
  weeklyReview: z.boolean(),
  weeklyReviewDay: z.number().int().min(0).max(6),
  weeklyReviewTime: z.string(),
  delivery: z.enum(DELIVERY_CHANNELS),
  machineName: z.string(),
  timezone: z.string().nullable(),
  capabilities: z.object({
    tasks: z.boolean(),
    memory: z.boolean(),
    connected: z.boolean(),
    automations: z.boolean().optional(),
  }),
  // How much of the machine chat may touch (Puny God). Editable; restart-wired.
  agentMode: z.enum(AGENT_MODES),
  // What coding agents are told while batch mode is on. Editable, applied live. Absent on older daemons.
  batchInstructions: z.string().optional(),
  // Read-only display
  apiUrl: z.string(),
  chatPort: z.number().int(),
  // Where Puny God's shell/edits run. Config-only for now (not phone-editable) so the
  // location can be re-pointed later without a UI; surfaced read-only.
  shellCwd: z.string(),
  vaultPath: z.string(),
  notesPath: z.string().nullable(),
  workspaceRoot: z.string().nullable(),
  repos: z.array(z.object({ id: z.string(), path: z.string() })),
  repoRoots: z.array(z.string()),
  hasOauthToken: z.boolean(),
});

// The editable subset the phone may write. Every field optional (a sparse patch); secrets
// and read-only fields are intentionally excluded, so the daemon rejects anything else.
/** What a coding agent is told while batch mode is on. The owner can reword it in Settings. */
export const DEFAULT_BATCH_INSTRUCTIONS = 'Batch mode is on: more messages are queued for this conversation. Keep implementing. Commit each finished item on its own as soon as its targeted checks pass, staging only that item\'s files and reviewing the staged diff. Defer full builds and broad regression checks until the queue is empty. Do not merge. You may open a draft PR early, but push once per batch, when the queue is empty, not after every commit. When the queue is empty, run the full relevant checks, fix failures, push, and mark the PR ready. Use the queue status supplied with each turn; if it is unavailable, do not assume the queue is empty.';
export const BATCH_INSTRUCTIONS_MAX = 4000;

export const DaemonConfigPatchSchema = z
  .object({
    sttModel: SpeechModelIdSchema,
    chatProvider: z.enum(['claude', 'codex']),
    codeProvider: z.enum(['claude', 'codex']),
    backgroundFallback: z.boolean(),
    chatModel: z.string().min(1),
    chatEffort: z.enum(EFFORT_LEVELS),
    codeModel: z.string().min(1),
    codeEffort: z.enum(EFFORT_LEVELS),
    modelDefaults: ModelDefaultsSchema,
    modelLoadouts: ModelLoadoutsSchema,
    reflect: z.boolean(),
    allowInPlace: z.boolean(),
    briefingTime: timeString,
    weeklyReview: z.boolean(),
    weeklyReviewDay: z.number().int().min(0).max(6),
    weeklyReviewTime: timeString,
    delivery: z.enum(DELIVERY_CHANNELS),
    machineName: z.string().min(1),
    timezone: z.string().min(1),
    capabilities: DaemonCapabilitiesPatchSchema,
    agentMode: z.enum(AGENT_MODES),
    batchInstructions: z.string().trim().min(1).max(BATCH_INSTRUCTIONS_MAX),
  })
  .partial();

export const SteerRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('steer'),
  targetId: z.uuidv7(),
  prompt: z.string().trim().min(1).max(8000),
  images: harnessImagesField,
  imageOnly: z.boolean().optional(),
  /** Prepared uploads for a live instruction. They bind to the target turn, which is the requestId for reads. */
  uploadedImages: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
  uploadedFiles: z.array(FileUploadIdSchema).max(FILE_MAX_COUNT).optional(),
});
export const QueueControlRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('queue-control'),
  targetId: z.uuidv7(),
  /** `batch-*` sets the owner's batch mode for this message's conversation until its queue empties. */
  action: z.enum(['cancel', 'steer', 'draft', 'pause', 'resume', 'batch-on', 'batch-off', 'batch-auto', 'reorder']),
  /** All waiting messages in current order. Omit beforeId to move the target to the end. */
  expectedOrder: z.array(z.uuidv7()).min(2).max(100).optional(),
  beforeId: z.uuidv7().optional(),
  /** Only return document bytes to clients that explicitly support restoring them. */
  includeFiles: z.boolean().optional(),
  /** Restore uploaded documents by verified metadata, without downloading their bytes. */
  includeUploadedFiles: z.boolean().optional(),
  activeId: z.uuidv7().optional(),
}).refine(({ action, expectedOrder, targetId, beforeId, senderKind, activeId, includeFiles, includeUploadedFiles }) => {
  if (action !== 'reorder') return expectedOrder === undefined && beforeId === undefined;
  return senderKind === 'human' && !activeId && includeFiles === undefined && includeUploadedFiles === undefined &&
    !!expectedOrder && new Set(expectedOrder).size === expectedOrder.length && expectedOrder.includes(targetId) &&
    (!beforeId || (beforeId !== targetId && expectedOrder.includes(beforeId)));
}, 'Invalid queue reorder request');
export const PermissionRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('permission'),
  targetId: z.uuidv7(),
  approvalId: z.uuidv7(),
  decision: z.enum(['allow', 'deny']),
});
export const ProgressCheckRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('progress-check'),
  targetId: z.uuidv7(),
});

export const CodingProgressSchema = z.object({
  state: z.enum(['checking', 'working', 'needs_input', 'uncertain']),
  detail: z.string().min(1).max(600),
  assessment: z.string().max(600).optional(),
  checkedAt: z.number().int().nonnegative(),
  lastActivityAt: z.number().int().nonnegative(),
});
export type CodingProgress = z.infer<typeof CodingProgressSchema>;
export const CodingProgressEventSchema = z.object({
  type: z.literal('coding_progress'),
  requestId: z.uuidv7(),
  repoId: z.string().min(1).max(200),
  workerId: z.uuidv7().optional(),
  progress: CodingProgressSchema,
  notify: z.boolean().optional(),
});
export const ModelsRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('models'),
  provider: AgentProviderSchema,
  context: z.object({ repoId: z.string().min(1), mode: z.enum(['worktree', 'in-place']).optional(), workerId: z.string().min(1).optional() }).optional(),
  sessionId: z.string().min(1).max(10000).optional(),
});

export const UsageRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('usage'),
  provider: AgentProviderSchema,
});

export const CommandsRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('commands'),
  provider: AgentProviderSchema,
  context: z.object({
    repoId: z.string().min(1),
    mode: z.enum(['worktree', 'in-place']).optional(),
    workerId: z.string().min(1).optional(),
  }).optional(),
});

export const McpStatusRequestSchema = CommandsRequestSchema.extend({ kind: z.literal('mcp-status') });
export const AgentMcpServerSchema = z.object({
  name: z.string().min(1).max(200),
  status: z.enum(['connected', 'pending', 'failed', 'needs-auth', 'disabled', 'unknown']),
  toolCount: z.number().int().nonnegative().optional(),
});
export type AgentMcpServer = z.infer<typeof AgentMcpServerSchema>;

// Read the daemon's current config for the Daemon Settings screen.
export const GetConfigRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('getConfig'),
  connectionHealth: z.strictObject({ computerId: z.string().min(1).max(300), history: z.boolean() }).optional(),
});

// Write a config patch. `restart` asks the daemon to relaunch after persisting, so that
// boot-wired fields (schedules/delivery/capabilities) actually take effect — the phone
// sets it only when the patch touches one of those.
export const SetConfigRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('setConfig'),
  patch: DaemonConfigPatchSchema,
  restart: z.boolean().optional(),
});

// Phone → daemon: give me the attention board for the Dashboard (#320). `refresh` forces a
// recompose even when the daemon has a recent one cached — that's the pull-to-refresh gesture,
// as opposed to the cheap fetch the screen does when it opens.
export const AttentionRequestSchema = HarnessRequestBase.extend({
  kind: z.literal('attention'),
  refresh: z.boolean().optional(),
});

export const HarnessRequestSchema = z.discriminatedUnion('kind', [
  HarnessRequestBase.extend({ kind: z.literal('provider-accounts'), command: ProviderAccountCommandSchema }),
  HarnessRequestBase.extend({ kind: z.literal('file-upload'), command: FileUploadCommandSchema }),
  // Only bulk bytes can bypass the relay. Each read still needs a retained turn.
  HarnessRequestBase.extend({ kind: z.literal('attachment-peer'), computerId: z.string().min(1).max(128), offer: z.string().min(1).max(8192) }),
  HarnessRequestBase.extend({ kind: z.literal('attachment-read'), command: AttachmentReadCommandSchema, peerId: z.uuidv7().optional() }),
  HarnessRequestBase.extend({ kind: z.literal('attachment-delete'), command: AttachmentDeleteCommandSchema }),
  /** A relay-authenticated device asks for a short-lived proof it may use the computer's loopback attachment routes. */
  HarnessRequestBase.extend({ kind: z.literal('attachment-session') }),
  HarnessRequestBase.extend({ kind: z.literal('video-upload'), command: VideoUploadCommandSchema }),
  HarnessRequestBase.extend({ kind: z.literal('workspaces'), command: WorkspaceCommandSchema }),
  HarnessRequestBase.extend({ kind: z.literal('workspace-io'), command: WorkspaceIOCommandSchema }),
  HarnessRequestBase.extend({ kind: z.literal('recall'), command: RecallCommandSchema }),
  HarnessRequestBase.extend({
    kind: z.literal('voice-capture'),
    credentialId: z.uuid(),
    captureId: z.uuid(),
    audio: VoiceCaptureAudioSchema,
  }),
  HarnessRequestBase.extend({
    kind: z.literal('voice-capture-status'),
    credentialId: z.uuid(),
    captureId: z.uuid(),
  }),
  HarnessRequestBase.extend({
    kind: z.literal('transcribe'),
    audio: SpeechAudioSchema,
  }),
  HarnessRequestBase.extend({
    kind: z.literal('getAutomations'),
    jobId: z.string().max(120).optional(),
    runId: z.string().max(120).optional(),
    before: z.string().max(120).optional(),
    limit: z.number().int().min(1).max(30).optional(),
  }),
  HarnessRequestBase.extend({
    kind: z.literal('automation'),
    command: AutomationCommandSchema,
  }),
  QueueControlRequestSchema,
  SteerRequestSchema,
  PermissionRequestSchema,
  ProgressCheckRequestSchema,
  ModelsRequestSchema,
  HarnessRequestBase.extend({ kind: z.literal('account-usage'), query: AccountUsageQuerySchema }),
  UsageRequestSchema,
  CommandsRequestSchema,
  McpStatusRequestSchema,
  AskRequestSchema,
  BriefingRequestSchema,
  JournalRequestSchema,
  CodeRequestSchema,
  RepoListRequestSchema,
  ListPrsRequestSchema,
  CloneRepoRequestSchema,
  CloneRepositoryRequestSchema,
  CancelRequestSchema,
  PullRequestSchema,
  GetConfigRequestSchema,
  SetConfigRequestSchema,
  IncidentReportRequestSchema,
  AttentionRequestSchema,
  VoiceDiagReportRequestSchema,
]);

// ---- Approval control channel (M7 permission bridge) ----------------------

// Engine → phone: a mutating/risky tool call that Claude Code's auto mode
// escalated (via a PreToolUse hook). `id` correlates the response; `requestId`
// ties it to the parent `code` turn.
export const ApprovalRequestSchema = z.object({
  type: z.literal('approval_request'),
  id: z.uuidv7(),
  requestId: z.uuidv7(),
  toolName: z.string(),
  toolInput: z.record(z.string(), z.unknown()).optional(),
  cwd: z.string().optional(),
});

// Phone → engine: the human's decision, echoed back to the hook.
export const ApprovalResponseSchema = z.object({
  type: z.literal('approval_response'),
  id: z.uuidv7(),
  decision: z.enum(APPROVAL_DECISIONS),
});

// Server → phone presence: whether this user's daemon is connected to the room, and
// its friendly machine name. Pushed when the phone joins and whenever the daemon
// joins/leaves, so the phone can name the machine and distinguish "my socket is
// down" from "the daemon is offline". Server-originated — not part of the opaque bridge.
export const RoomPresenceSchema = z.object({
  type: z.literal('presence'),
  daemonConnected: z.boolean(),
  machine: z.string().nullable(),
});

// Server → phone: another device signed in as this user wants the same room, and the relay
// pairs exactly one phone per user. `rejected` means this socket lost — someone else was already
// here and keeps the room; `evicted` means it was holding the room and a device that asked to
// take over has replaced it. Either way the socket is closed immediately afterwards, and the
// phone parks instead of redialling: two devices that both auto-reconnect evict each other about
// once a second, forever (#221). Sent in-band rather than left to the close code because the
// phone usually observes 1005 — the socket dies before the server's reason lands.
export const DeviceConflictSchema = z.object({
  type: z.literal('device_conflict'),
  outcome: z.enum(['rejected', 'evicted']),
});

// Daemon → phone attention board (#320): the short piece of prose Lucid writes for the
// Dashboard's top card. Unsolicited — it is not a reply to anything the phone asked for, so it
// carries no `requestId` and is not part of a turn. That's deliberate on two counts: the relay
// forwards a requestId-less frame verbatim without trying to buffer or seq-stamp it, and the
// daemon must send it with the raw sender rather than the turn-aware one.
//
// The cost of having no `requestId` is that the relay won't hold it for a phone that's offline,
// so a push can be missed. The phone caches the last board and the daemon recomposes on its next
// trigger, so a miss heals rather than persisting.
export const AttentionBoardEntrySchema = z
  .object({
    /** Short all-caps eyebrow for the card ("WORK", "SHIPPING"). Absent → the card says ATTENTION. */
    label: z.string().optional(),
    text: z.string(),
    /** Existing task behind the card's Open task action. Older boards may have no target. */
    taskId: z.string().min(1).optional(),
    /** Optional AI-authored runs. Unknown/invalid styles fall back to the plain text. */
    segments: z.unknown().optional(),
  })
  .transform(({ segments: input, ...board }) => {
    const segments = validatedCardSegments(board.text, input);
    return { ...board, ...(segments ? { segments } : {}) };
  });

export const AttentionBoardSchema = z.object({
  type: z.literal('attention_board'),
  /** One entry per card. Composed together and replaced together — boards are a derived view of
   *  tasks + memory, never the durable record of anything, so there's no per-board lifetime to
   *  preserve across a recompose. Capped by the composer, not here. */
  boards: z.array(AttentionBoardEntrySchema),
  /** When the daemon composed them (ISO). The phone renders age and drops stale ones, so this is
   *  composition time — never send or receive time. */
  writtenAt: z.string(),
});

// ---- Journal entries -------------------------------------------------------

// One past run in Lucid's journal — a briefing, weekly review, or ask. Sourced
// from the daemon's run log; `kind` is free-form so new job types need no schema
// change.
export const JournalEntrySchema = z.object({
  id: z.string(),
  kind: z.string(),
  title: z.string(),
  body: z.string(),
  createdAt: z.string(),
  costUsd: z.number().optional(),
});

// ---- Responses (buffered, non-streaming) ----------------------------------

const HarnessResponseBase = z.object({
  requestId: z.uuidv7(),
});

export const AskResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('ask'),
  text: z.string(),
  sessionId: z.string().optional(),
  costUsd: z.number().optional(),
});

export const BriefingResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('briefing'),
  text: z.string(),
  costUsd: z.number().optional(),
});

export const JournalResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('journal'),
  entries: z.array(JournalEntrySchema),
  nextBefore: z.string().optional(),
});

export const RepoListResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('repos'),
  repos: z.array(
    z.object({
      id: z.string(),
      /** The branch currently checked out in the real repo (#121) — what an in-place
       *  turn would commit onto. Omitted by daemons predating the mode picker, and
       *  when HEAD is detached. */
      branch: z.string().optional(),
      /** Whether this daemon permits in-place turns at all. Absent → treat as false,
       *  so an older daemon never has the option offered for it. */
      allowInPlace: z.boolean().optional(),
      /** The repo's GitHub web base (`https://github.com/owner/repo`), when `origin` is a
       *  github.com remote — the phone's GitHub fab appends `/pulls`, `/issues`, `/projects`.
       *  Absent for non-GitHub repos and for daemons predating this field. */
      htmlUrl: z.string().optional(),
    }),
  ),
});

// One open PR, trimmed to what the Code tab renders. `headRefName` is the PR's source branch —
// the phone matches it against the session branch to pick the "this session" chip.
export const PrInfoSchema = z.object({
  number: z.number().int(),
  title: z.string(),
  url: z.string(),
  headRefName: z.string(),
  isDraft: z.boolean(),
});

export const PrListResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('prs'),
  /** The branch this coding session commits onto (its `lucid/<repoId>` worktree branch, or the
   *  live checkout branch in-place), so the phone can highlight the PR whose head matches. */
  branch: z.string().optional(),
  prs: z.array(PrInfoSchema),
  /** Set when the lookup couldn't run — `gh` missing/unauthed, or no GitHub remote — so the phone
   *  can explain an empty list instead of showing a bare blank. */
  error: z.string().optional(),
});

// Answer to a `getConfig`/`setConfig` request. Always carries the daemon's current
// (redacted) config so the phone re-renders from truth. `needsRestart` is true when a
// `setConfig` patch touched a boot-wired field; `restarting` is true when the daemon is
// about to relaunch to apply it (the socket will drop and presence will blip).
export const ConfigResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('config'),
  config: DaemonConfigViewSchema,
  connectionHealth: ConnectionHealthSchema.optional(),
  needsRestart: z.boolean().optional(),
  restarting: z.boolean().optional(),
  error: z.string().optional(),
});

// Daemon → phone: the incident bundle was written (or couldn't be). `path` + `summary` let
// the phone confirm and show the failure class the daemon found in the join (#314).
export const IncidentAckResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('incident'),
  written: z.boolean(),
  path: z.string().optional(),
  summary: z.string().optional(),
});

// Daemon → phone reply to an `attention` request. `board` is null when the daemon has nothing
// and couldn't compose one (offline, or the model returned empty) — the phone keeps whatever it
// had cached rather than clearing the card on a failed refresh.
export const AttentionResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('attention'),
  /** Null when the daemon has nothing and couldn't compose — the phone keeps what it cached
   *  rather than clearing the Deck on a failed refresh. */
  board: z
    .object({
      boards: z.array(AttentionBoardEntrySchema),
      writtenAt: z.string(),
    })
    .nullable(),
});

// Daemon → phone: the voice-diag bundle was written (or couldn't be). `path` lets the phone
// confirm and (later) surface where it landed.
export const VoiceDiagAckResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('voice-diag'),
  written: z.boolean(),
  path: z.string().optional(),
});

export const ControlResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('control'),
  accepted: z.boolean(),
  message: z.string().optional(),
  queueSteerUnavailable: z.enum(['linked-reply', 'turn-changed']).optional(),
  /** Accepted live input changed this conversation without creating a new turn. */
  historyScope: z.object({ kind: z.literal('code'), repoId: z.string(), workerId: z.string().optional(), mode: z.string().optional() }).optional(),
  queuedDraft: z.object({ text: z.string(), images: z.array(HarnessImageSchema).optional(), files: z.array(HarnessFileSchema).max(FILE_MAX_COUNT).optional(),
    uploadedFiles: z.array(FileUploadMetadataSchema).max(FILE_MAX_COUNT).optional() }).optional(),
});
/** Provider catalog metadata. Optional fields keep older daemon replies readable. */
export const AgentModelOptionSchema = z.object({
  id: z.string(),
  label: z.string(),
  efforts: z.array(z.string()),
  resolvedId: z.string().optional(),
  description: z.string().optional(),
  isDefault: z.boolean().optional(),
  defaultEffort: z.string().optional(),
  /** Set on the default model: 'saved' when Settings chose it, 'latest' when it was computed from the catalog. */
  defaultSource: z.enum(['saved', 'latest']).optional(),
  upgrade: z.string().optional(),
  supportsFastMode: z.boolean().optional(),
});
export type AgentModelOption = z.infer<typeof AgentModelOptionSchema>;

export const ModelsResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('models'),
  provider: AgentProviderSchema,
  models: z.array(AgentModelOptionSchema),
});

export const UsageResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('usage'),
  usage: AiUsageSchema,
});

export const CommandsResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('commands'),
  provider: AgentProviderSchema,
  commands: z.array(
    z.object({
      name: z.string(),
      description: z.string(),
      argumentHint: z.string(),
      acceptsArguments: z.boolean().optional(),
      startsConversation: z.boolean().optional(),
      aliases: z.array(z.string()).optional(),
      clearsContext: z.boolean().optional(),
    }),
  ),
});

export const McpStatusResponseSchema = HarnessResponseBase.extend({
  kind: z.literal('mcp-status'),
  provider: AgentProviderSchema,
  servers: z.array(AgentMcpServerSchema).max(1000),
});

export const HarnessResponseSchema = z.discriminatedUnion('kind', [
  HarnessResponseBase.extend({ kind: z.literal('clone-repository'), plan: ClonePlanSchema, cloned: z.boolean().optional() }),
  HarnessResponseBase.extend({ kind: z.literal('provider-accounts'), accounts: ProviderAccountsViewSchema }),
  HarnessResponseBase.extend({ kind: z.literal('file-upload'), receipt: FileUploadReceiptSchema }),
  HarnessResponseBase.extend({ kind: z.literal('attachment-peer'), answer: z.string().min(1).max(8192) }),
  HarnessResponseBase.extend({ kind: z.literal('attachment-read'), result: AttachmentReadResultSchema, direct: z.literal(true).optional() }),
  HarnessResponseBase.extend({ kind: z.literal('attachment-delete'), attachment: ChatAttachmentSchema }),
  HarnessResponseBase.extend({ kind: z.literal('attachment-session'), token: z.string().min(32).max(128), expiresAt: z.string().datetime() }),
  HarnessResponseBase.extend({ kind: z.literal('video-upload'), receipt: VideoUploadReceiptSchema }),
  HarnessResponseBase.extend({ kind: z.literal('workspaces'), snapshot: WorkspaceSnapshotSchema }),
  HarnessResponseBase.extend({ kind: z.literal('workspace-io'), result: z.unknown() }),
  HarnessResponseBase.extend({ kind: z.literal('recall'), result: RecallResponseSchema }),
  HarnessResponseBase.extend({
    kind: z.literal('voice-capture'),
    receipt: VoiceCaptureReceiptSchema.nullable(),
  }),
  HarnessResponseBase.extend({
    kind: z.literal('transcription'),
    transcript: SpeechTranscriptSchema,
  }),
  HarnessResponseBase.extend({
    kind: z.literal('automations'),
    snapshot: AutomationSnapshotSchema,
  }),
  ControlResponseSchema,
  ModelsResponseSchema,
  HarnessResponseBase.extend({ kind: z.literal('account-usage'), result: AccountUsageResultSchema }),
  UsageResponseSchema,
  CommandsResponseSchema,
  McpStatusResponseSchema,
  AskResponseSchema,
  BriefingResponseSchema,
  JournalResponseSchema,
  RepoListResponseSchema,
  PrListResponseSchema,
  ConfigResponseSchema,
  IncidentAckResponseSchema,
  AttentionResponseSchema,
  VoiceDiagAckResponseSchema,
]);

// ---- Streaming events (over SSE) ------------------------------------------

// A token/tool/done/error event. `requestId` correlates each event to its
// originating request so a single socket can multiplex concurrent streams. This
// is the wire mirror of the runtime's ExecutorStreamEvent, plus correlation and
// a `tool_call` event for surfacing agentic tool use on the phone.
//
// The daemon also stamps a top-level monotonic-per-`requestId` `seq` on every one of
// these frames (starting at 1) as it writes them to its durable turn log — the phone
// de-dups by it and a `pull` replays by it. `seq` is transport metadata, deliberately
// kept OUT of this schema (the relay forwards frames verbatim and never validates them
// through here), so it isn't a member below.
export const HarnessStreamEventSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('compaction'), requestId: z.uuidv7(), phase: z.enum(['start', 'end']) }),
  CodingProgressEventSchema,
  z.object({ type: z.literal('artifact'), requestId: z.uuidv7(), artifact: ArtifactSchema }),
  /** An agent delivered a file through attach_file; the bytes live in the computer's attachment store. */
  z.object({ type: z.literal('attachment'), requestId: z.uuidv7(), attachment: ChatAttachmentSchema }),
  /** An agent asked for decisions through present_decisions; the person's marks stay on their device. */
  z.object({ type: z.literal('decisions'), requestId: z.uuidv7(), set: DecisionSetSchema }),
  z.object({
    type: z.literal('queue_state'),
    requestId: z.uuidv7(),
    state: z.enum(['queued', 'running']),
    steeringBlocked: z.literal('linked-reply').optional(),
    /** A restriction on this waiting message, independent of the running turn. A reason from a newer
     * daemon is dropped, so it cannot cost an older app the rest of the queue state. */
    separateTurn: SeparateTurnReasonSchema.optional().catch(undefined),
    /** Zero-based place among waiting Code messages. Older daemons omit it. */
    queuePosition: z.number().int().nonnegative().optional(),
    paused: z.boolean().optional(),
    blockedBy: z.uuidv7().optional(),
    message: z.string().optional(),
    /** The provider could not be reached and nothing has run. `message` says what happens next. */
    waiting: z.literal('connection').optional(),
    /** A running turn only waits on a background job, or a queued message stays behind one.
     * `message` says which. Older apps ignore the flag. */
    backgroundWait: z.literal(true).optional(),
  }),
  z.object({
    // Durable receipt written before execution; recovery only pulls saved output.
    type: z.literal('accepted'),
    requestId: z.uuidv7(),
    scope: z.object({ kind: z.string(), repoId: z.string().optional(),
      workerId: z.string().optional(), mode: z.string().optional() }).optional(),
    /** The request's uploads, resolved: uploadedImages, then uploadedFiles, then videos. */
    attachments: z.array(ChatAttachmentSchema).max(12).optional(),
  }),
  z.object({
    type: z.literal('session'),
    requestId: z.uuidv7(),
    sessionId: z.string(),
  }),
  ApprovalRequestSchema,
  z.object({
    type: z.literal('approval_resolved'),
    requestId: z.uuidv7(),
    id: z.uuidv7(),
  }),
  z.object({
    type: z.literal('delta'),
    requestId: z.uuidv7(),
    text: z.string(),
  }),
  z.object({
    type: z.literal('tool_call'),
    requestId: z.uuidv7(),
    name: z.string(),
    phase: z.enum(['start', 'end']),
    itemId: z.string().optional(),
    outcome: z.string().optional(),
  }),
  z.object({
    type: z.literal('done'),
    requestId: z.uuidv7(),
    text: z.string(),
    sessionId: z.string().optional(),
    costUsd: z.number().optional(),
    // True when the daemon had a `resume` handle but it produced nothing in time, so it
    // silently restarted as a FRESH (memoryless) Claude session. The reply is real but
    // has no memory of earlier turns — the phone surfaces/counts this so a silent
    // conversation reset is never invisible again (the root cause behind the #107 wipe).
    freshStart: z.boolean().optional(),
    recovered: z.boolean().optional(),
  }),
  z.object({
    // The result of a `code` turn (M7): the diff the turn produced, ready for the
    // phone to review (Apply/Discard). Sent after the model's `done`. `branch` is
    // the session's `lucid/<repoId>` branch in worktree mode, or the repo's live
    // branch in-place; `mode` says which, so the phone can trust its own subtitle.
    type: z.literal('code_result'),
    requestId: z.uuidv7(),
    branch: z.string(),
    diff: z.string(),
    /** What the turn changed in tracked files: line counts and paths. The phone shows this in
     *  place of a diff. Absent when nothing changed or the count could not be taken. */
    changes: z.object({
      added: z.number().int().nonnegative(),
      removed: z.number().int().nonnegative(),
      files: z.array(z.string()).max(40),
    }).optional(),
    summary: z.string().optional(),
    mode: z.enum(WORKSPACE_MODES).optional(),
    // Historical provenance for in-place turns whose expected branch was stale.
    // Routine checkout changes are not user-facing warnings.
    movedFrom: z.string().optional(),
    checkpointWarning: z.string().optional(),
  }),
  z.object({
    // The result of a `clone` turn (#78): the new repo's id, once cloned into the
    // workspace root, so the phone can refresh the picker and open it.
    type: z.literal('clone_result'),
    requestId: z.uuidv7(),
    repoId: z.string(),
  }),
  // The provider is retrying a failed request by itself. Advisory, and logged like any other
  // frame so a desktop that is reopened mid-retry still shows it.
  z.object({
    type: z.literal('retry'),
    requestId: z.uuidv7(),
    attempt: z.number().int().positive(),
    maxRetries: z.number().int().positive(),
    retryInMs: z.number().int().nonnegative(),
    kind: z.enum(PROVIDER_ERROR_KINDS).optional(),
    provider: z.enum(['claude', 'codex']).optional(),
  }),
  z.object({
    type: z.literal('error'),
    requestId: z.uuidv7(),
    message: z.string(),
    code: z.string().optional(),
    // A provider turn failure: what it means, and the provider's original text when it differs.
    kind: z.enum(PROVIDER_ERROR_KINDS).optional(),
    detail: z.string().max(PROVIDER_ERROR_DETAIL_MAX).optional(),
    provider: z.enum(['claude', 'codex']).optional(),
  }),
  // A `cancel` request successfully stopped this in-flight turn.
  z.object({
    type: z.literal('cancelled'),
    requestId: z.uuidv7(),
    queueAction: z.enum(['cancel', 'steer']).optional(),
  }),
]);

// ---- Message (forward-compat: chat + M4 agent turns) ----------------------

// A single conversational turn. Carries `senderKind` so an agent reply can later
// be posted into an M4 DM thread next to human messages (same shape, one
// `author_kind`). Interactive chat (#257) builds its request/stream on top of
// this; it is intentionally minimal here.
export const HarnessMessageSchema = z.object({
  id: z.uuidv7(),
  senderKind: z.enum(SENDER_KINDS),
  text: z.string(),
  createdAt: z.string(),
});
