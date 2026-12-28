import { TurnReplay, type CodeRequest } from '@lucidity/shared';
import { ProviderAccountsViewSchema, type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';
import { ChatAttachmentSchema, AttachmentReadResultSchema, providerFailureFromFrame, type ProviderFailure, type ChatAttachment, type AttachmentReadCommand, type AttachmentReadResult } from '@lucidity/shared';
import { FileUploadReceiptSchema, type FileUploadCommand, type FileUploadReceipt } from '@lucidity/shared';
import { WorkspaceSnapshotSchema, type WorkspaceSnapshot as WorkspaceUpdateSnapshot, CodingProgressSchema, type CodingProgress } from '@lucidity/shared';
import { attachmentPayload } from './attachmentPayload';
import { ArtifactSchema, type Artifact } from '@lucidity/shared';
import { DecisionSetSchema, providerRetryFromFrame, type DecisionSet, type ProviderRetry } from '@lucidity/shared';
import type { DiffChanges } from './diffChanges';
import { perf } from './perfMeter';
import {
  DEVICE_INSTALLATION_PROOF_HEADER,
  ConnectionSupervisor,
  CodeReadRoutes,
  type CodeReadRequest,
  type CodeReadResult,
  type CodeReadScope,
  type CodeConnectionInput,
  interactiveRoomRequest,
  passiveRoomRequest,
  type DeviceActivity,
  HarnessStreamEventSchema, SeparateTurnReasonSchema, type SeparateTurnReason,
  ControlResponseSchema,
  VideoUploadReceiptSchema,
  RecallResponseSchema,
  type VideoUploadCommand,
  type VideoUploadReceipt,
  AiUsageSchema,
  type AiUsage,
  type AgentCommandOption,
  ComputerPresenceSchema,
  SpeechAudioSchema,
  SpeechTranscriptSchema,
  SPEECH_REQUEST_TIMEOUT_MS,
  type SpeechAudio,
  type SpeechTranscript,
  computerAvailability,
  sessionProvider,
  validatedCardSegments,
  type ComputerPresence,
  type ComputerProvider,
  AutomationSnapshotSchema,
  type AutomationSnapshot,
  type AutomationCommand,
} from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import type {
  AgentModelOption,
  HarnessStreamEvent,
  HarnessResponse,
  WorkspaceMode,
  PrInfo,
  HarnessImage,
  HarnessFile,
  WorkerStatus,
  DaemonConfigView,
  DaemonConfigPatch,
  ConfigResponse,
  VoiceDiagReportRequest,
  MessageWithAuthor,
  AttentionBoardEntry,
} from '@lucidity/shared';
import { FlightRecorder, type TurnRecord, type FlightRecorderStore } from './flightRecorder';
import { MobileLanReads, type MobileLanOwner } from './mobileLanReads';

export type { PrInfo, DaemonConfigView, DaemonConfigPatch };
export type { TurnRecord } from './flightRecorder';
type TurnScope = NonNullable<Extract<HarnessStreamEvent, { type: 'accepted' }>['scope']>;
export type CodeRecoveryScope = {
  computerId: string;
  repoId: string;
  workerId?: string;
  mode: WorkspaceMode;
  current(): boolean;
};
type BoundCodeRecovery = CodeRecoveryScope & { computerEpoch: number; rejected?: true };

function matchesCodeRoute(scope: CodeRecoveryScope, route: TurnScope): boolean {
  return route.kind === 'code' && scope.repoId === route.repoId && scope.workerId === route.workerId &&
    (route.mode === undefined || scope.mode === route.mode);
}

/** Push and pull share validation so neither path can discard a card's styling or task link. */
function readAttentionBoards(value: unknown): AttentionBoardEntry[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((board) => {
    if (!board || typeof board !== 'object') return [];
    const entry = board as {
      label?: unknown;
      text?: unknown;
      taskId?: unknown;
      segments?: unknown;
    };
    if (typeof entry.text !== 'string' || !entry.text) return [];
    const segments = validatedCardSegments(entry.text, entry.segments);
    return [
      {
        text: entry.text,
        ...(typeof entry.label === 'string' ? { label: entry.label } : {}),
        ...(typeof entry.taskId === 'string' && entry.taskId.trim()
          ? { taskId: entry.taskId.trim() }
          : {}),
        ...(segments ? { segments } : {}),
      },
    ];
  });
}

/** The daemon's answer to a `prs` request: the repo's open PRs, plus the branch this coding
 *  session commits onto so the phone can highlight the PR whose head matches. `error` is set when
 *  the lookup couldn't run (no `gh`, unauthed, no GitHub remote). */
export interface PrsResult {
  branch?: string;
  prs: PrInfo[];
  error?: string;
}

/**
 * Phone-side client for the Lucid harness room (M6). Opens ONE WebSocket to
 * `/api/room?role=phone` (Clerk token in the handshake header), sends `ask`
 * requests, and streams the reply back — correlated by request id so one socket
 * multiplexes turns. The room is transport-only; the model runs on the user's
 * daemon (`claude -p`), so a reply only arrives if that daemon peer is connected
 * — hence the per-request timeout that surfaces "Lucid unreachable".
 *
 * Most wire messages use lightweight structural checks. Shared validators cover
 * presence and AI-authored card styles, including their limits and fallback behavior.
 */

export type RoomStatus = 'idle' | 'connecting' | 'open' | 'closed';

/** Why we gave up the room to another device — see {@link RoomClientOptions.onYield}. */
export type DeviceYield = 'rejected' | 'evicted';

/** One repo the daemon will code in. `branch` is what's checked out on the Mac right now
 *  (absent on a detached HEAD, or from a daemon predating #121); `allowInPlace` is that
 *  machine's standing answer to whether a turn may run in the checkout at all. */
export interface RepoRow {
  id: string;
  branch?: string;
  allowInPlace?: boolean;
  /** The repo's GitHub web base (`https://github.com/owner/repo`), when the daemon's `origin` is a
   *  github.com remote. The Code tab's GitHub fab opens it directly and appends `/issues`. Absent
   *  for non-GitHub repos and daemons predating the field. */
  htmlUrl?: string;
}

export type RoomDiagKind =
  | 'connect'
  | 'open'
  | 'close'
  | 'reconnect'
  | 'keepalive'
  | 'pong'
  | 'presence'
  // The daemon pushed an attention board for the Dashboard (#320) — unsolicited, no requestId.
  | 'attention'
  // A server-pushed chat frame (M4): message / typing / read. The room's one cross-user path.
  | 'chat'
  | 'send'
  | 'timeout'
  | 'lost'
  | 'recover'
  // The watchdog asked the computer again about a turn that had gone quiet (#505).
  | 'probe'
  | 'retry'
  | 'error'
  | 'dead'
  // App-lifecycle + freeze visibility: `background`/`foreground` AppState transitions, a
  // `suspend` keepalive that fired long-late (JS timers were frozen), and a `stale-send`
  // routed to the outbox because the socket only looked open. These turn the tell-tale
  // "silent hole in the log" of a background freeze into named, legible events.
  | 'background'
  | 'foreground'
  | 'suspend'
  | 'stale-send'
  // The daemon answered from a FRESH, memoryless session because a `resume` handle produced
  // nothing in time — the silent conversation reset behind the #107 memory-wipe, now logged.
  | 'session-reset'
  // A turn settled badly (cut off / memoryless) and the phone auto-filed an incident to the
  // Mac with no tap (#314 step 5). Throttled hard so it can never spam.
  | 'auto-incident'
  // Another device took (or already had) this user's one phone slot, so we parked instead of
  // redialling — the storm-breaker for #221.
  | 'yield';

/** One connection-lifecycle event for the dev diagnostics panel. */
export interface RoomDiagEvent {
  at: number; // Date.now() when it happened
  kind: RoomDiagKind;
  detail?: string;
  /** The turn this event belongs to, when it's message-scoped (send/timeout/lost/recover/
   *  retry/stale-send/session-reset/error). Absent on connection-lifecycle events
   *  (connect/open/close/keepalive/pong/presence/…). Lets a connection event be attributed to
   *  the turn(s) in flight when it fired — the correlation the incident merge is built on. */
  requestId?: string;
}

/** A point-in-time view of the socket's internals — what the diagnostics panel renders. */
export interface RoomSnapshot {
  status: RoomStatus;
  /** The room WebSocket URL this client is actually dialing — reveals an env/room mismatch
   *  (e.g. env says localhost but the socket is still on prod because it hasn't re-dialed). */
  url: string;
  /** Server-pushed daemon presence — is the Mac in THIS room? A socket can be `open` while
   *  this is false (wrong room, or daemon offline): the usual "green dot but Mac offline". */
  daemonConnected: boolean;
  machine: string | null;
  attempt: number;
  closeCode: number | null;
  pending: number;
  lost: number;
  outbox: number;
  lastInboundAt: number | null;
  lastPongAt: number | null;
  lastOpenAt: number | null;
  keepalivesSinceProof: number;
  pongsSeen: number;
  /** The longest gap ever seen between two inbound frames (ms). A large value flags a
   *  window where the socket went silent — e.g. an iOS background freeze — even after it
   *  has since recovered, so a past stall is still visible in the summary. */
  longestInboundGapMs: number;
  /** The most recent prompt turn ended abandoned (settled `lost`/`timeout` past its grace with no
   *  reply) — the dropped-reply the socket-only status can't see, since the socket is fine and the
   *  Mac may well have finished the turn. Clears the moment a newer turn succeeds. */
  lastTurnDropped: boolean;
  /** Parked because another device has the room (#221) — a deliberate not-connected that no
   *  amount of waiting will heal, as against the reconnecting kind. */
  yielded: DeviceYield | null;
  counters: Record<string, number>;
}

export interface AskCallbacks {
  onRecall?: (result: import('@lucidity/shared').RecallResponse) => void;
  onFileUpload?: (receipt: FileUploadReceipt) => void;
  onVideoUpload?: (receipt: VideoUploadReceipt) => void;
  onAttachments?: (attachments: ChatAttachment[], requestId: string) => void;
  onAttachment?: (attachment: ChatAttachment, seq?: number) => void;
  onDecisions?: (set: DecisionSet, seq?: number) => void;
  onAttachmentRead?: (result: AttachmentReadResult) => void;
  onArtifact?: (artifact: Artifact, seq?: number) => void;
  onWorkspaces?: (snapshot: import('@lucidity/shared').WorkspaceSnapshot) => void;
  onWorkspaceIO?: (result: unknown) => void;
  onAutomations?: (snapshot: AutomationSnapshot) => void;
  onTiming?: (frame: import('@lucidity/shared').TurnTimingFrame) => void;
  onCompaction?: (phase: 'start' | 'end', seq?: number) => void;
  /** The provider is retrying a failed request by itself. Never sent by an older computer. */
  onRetry?: (retry: ProviderRetry, seq?: number) => void;
  onQueueState?: (state: 'queued' | 'running', seq?: number, held?: { blockedBy?: string; message?: string; paused?: boolean; waiting?: boolean; jobWait?: string; separateTurn?: SeparateTurnReason }) => void;
  onControl?: (result: { accepted: boolean; message?: string }) => void;
  onModels?: (models: AgentModelOption[]) => void;
  onUsage?: (usage: AiUsage) => void;
  onCommands?: (commands: AgentCommandOption[]) => void;
  onSession?: (sessionId: string, seq?: number) => void;
  onApproval?: (
    approval: {
      id: string;
      requestId: string;
      toolName: string;
      toolInput?: Record<string, unknown>;
      cwd?: string;
    },
    seq?: number
  ) => void;
  onCodingProgress?: (progress: CodingProgress, seq?: number) => void;
  onApprovalResolved?: (id: string, seq?: number) => void;
  /** A streamed token. `seq` is the frame's daemon-authored sequence number (absent from an
   *  older daemon) — the caller persists it as the turn's high-water mark so a later `pull`
   *  resumes from the right offset after a relaunch. */
  onDelta: (text: string, seq?: number) => void;
  onDone: (
    full: string,
    meta: { sessionId?: string; costUsd?: number; freshStart?: boolean; seq?: number }
  ) => void;
  onError: (message: string, seq?: number, code?: string, failure?: ProviderFailure) => void;
  /** The computer answered for this request, so it has it. */
  onAccepted?: () => void;
  /** Model settings and discovery use request-specific copy, without turn recovery. */
  modelRequestFailure?: string;
  /** A drop/timeout interrupted the turn but it's kept recoverable for the grace window —
   *  the daemon may still be working and the room replays the turn on reconnect. Distinct
   *  from {@link onError}: the UI keeps the partial reply and shows a "reconnecting" spinner
   *  instead of a red failure. Falls back to {@link onError} when a caller doesn't implement it. */
  onInterrupted?: (message: string) => void;
  /** The grace window elapsed with no recovery — the turn is truly abandoned. The UI settles
   *  the (kept) partial reply as a cut-off answer. */
  onGaveUp?: () => void;
  /** A tool the agent invoked during a coding turn (M7). `seq` as in {@link onDelta}. */
  onToolCall?: (name: string, phase: 'start' | 'end', seq?: number) => void;
  /** The diff produced by a coding turn on `branch`. Whether it was *committed* there depends on
   *  `mode`: worktree commits onto `lucid/<repoId>`; in-place leaves the checkout dirty (#128).
   *  `seq` as in {@link onDelta}. */
  onCodeResult?: (
    diff: string,
    branch: string,
    mode?: WorkspaceMode,
    movedFrom?: string,
    seq?: number,
    checkpointWarning?: string,
    changes?: DiffChanges
  ) => void;
  /** The daemon's allowlisted repos (answer to a `repos` request). */
  onRepos?: (repos: RepoRow[]) => void;
  /** The repo's open PRs + session branch (answer to a `prs` request). */
  onPrs?: (result: PrsResult) => void;
  onProviderAccounts?: (view: ProviderAccountsView) => void;
  /** The daemon's config (answer to a `getConfig`/`setConfig` request), plus whether a
   *  `setConfig` change needs / triggered a daemon restart. */
  onConfig?: (
    config: DaemonConfigView,
    meta: { needsRestart?: boolean; restarting?: boolean; error?: string }
  ) => void;
  onTranscription?: (transcript: SpeechTranscript) => void;
  /** A `clone` turn finished — the new repo's id, ready to pick (#78). */
  onCloneResult?: (repoId: string) => void;
  /** The user stopped this turn — daemon confirmed the run was aborted. */
  onCancelled?: (queueAction?: 'cancel' | 'steer', seq?: number, at?: number) => void;
  /** The daemon ack'd an `incident` report (#314): whether it wrote the bundle, where, and
   *  the failure class it found in the join. */
  onIncident?: (ack: { written: boolean; path?: string; summary?: string }) => void;
  /** The daemon ack'd a `voice-diag` capture: whether it wrote the bundle and where. */
  onVoiceDiag?: (ack: { written: boolean; path?: string }) => void;
  /** Reply to an `attention` pull (#320). Null when the daemon has nothing and couldn't
   *  compose — keep whatever is cached rather than clearing the Deck. */
  onAttention?: (reply: { boards: AttentionBoardEntry[]; writtenAt: string } | null) => void;
}

/**
 * A server-pushed chat frame (M4). Three shapes on one discriminant:
 *  - `message` carries the whole message, so a bubble renders with no round-trip;
 *  - `typing` is ephemeral and nothing persists it;
 *  - `read` reports which of MY messages the other side just read, so ticks advance.
 */
export type ChatEvent =
  | { type: 'group_changed'; conversationId: string }
  | {
      type: 'message';
      conversationId: string;
      message: MessageWithAuthor;
    }
  | {
      type: 'typing';
      conversationId: string;
      userId: string;
      handle: string | null;
    }
  | {
      type: 'read';
      conversationId: string;
      byUserId: string;
      messageIds: string[];
      at: string;
    };

export interface RoomClientOptions {
  indicatorScope?: { accountId: string; deviceId: string };
  pairedLan?: { accountId: string; deviceId: string; owner: MobileLanOwner };
  onComputer?: (presence: ComputerPresence) => void;
  onObservedEvent?: (event: HarnessStreamEvent, seq?: number, scope?: TurnScope) => void;
  /** ws(s)://host/api/room?role=phone */
  url: string;
  getToken: () => Promise<string | null>;
  getInstallationProof?: () => Promise<string | undefined>;
  onStatus?: (status: RoomStatus) => void;
  /** Raw close code (e.g. 4401 unauthorized) for diagnostics. */
  onClose?: (code: number) => void;
  /** Daemon presence pushed by the server: is the Mac's daemon connected, and its name. */
  onPresence?: (daemonConnected: boolean, machine: string | null) => void;
  /** Another device controls the room. `rejected` includes a connected read-only observer;
   *  `evicted` means another device took control. Null clears the warning when presence
   *  confirms control is available here. Only device_conflict parks reconnection. */
  onYield?: (outcome: DeviceYield | null) => void;
  /** Ms to wait for a first token before declaring the daemon unreachable. */
  firstTokenTimeoutMs?: number;
  /** Diagnostics tap (dev transparency panel) — fires on every connection lifecycle event. */
  onDiag?: (e: RoomDiagEvent) => void;
  /** The daemon pushed new attention boards for the Dashboard (#320). Unsolicited — they arrive
   *  whenever Lucid composes them, not in reply to a request, so this can't go through `pending`. */
  onAttentionBoard?: (boards: AttentionBoardEntry[], writtenAt: string) => void;
  /** The daemon pushed a fresh repo list (#121 follow-up) — unsolicited, when the Mac's checkout
   *  moved — so the header's branch updates without waiting for the next `repos` poll. */
  onReposPush?: (repos: RepoRow[]) => void;
  /** A chat frame the SERVER pushed because another user acted (M4): a new message, a
   *  typing indicator, or a read receipt. Unlike everything else here this doesn't come
   *  from the Mac — it's the room's one cross-user path. Never the source of truth; the
   *  message is committed before the push, so a missed frame heals on the next fetch. */
  onChatEvent?: (event: ChatEvent) => void;
  /** Persistence for the flight-recorder ledger (#314). The provider injects the file-backed
   *  store; omitted (e.g. a headless test) → the ledger stays in memory. Keeping it injected
   *  is also why this module has no expo-file-system import — it stays platform-agnostic. */
  recorderStore?: FlightRecorderStore;
  /** WebSocket factory seam — defaults to the platform `WebSocket`. A test injects a fake to
   *  drive the connection lifecycle (open/message/close) without a real socket. */
  socketFactory?: (url: string, options?: { headers?: Record<string, string> }) => WebSocket;
  /** Auto-file an incident to the Mac when a turn settles badly, with no tap (#314 step 5).
   *  Default on; set false to require the manual paperplane only. Throttled either way. */
  autoIncident?: boolean;
  /** Grace window before a lost turn is truly abandoned. Defaults to {@link LOST_GRACE_MS};
   *  a test shortens it to drive the give-up → auto-incident path quickly. */
  lostGraceMs?: number;
}

// RN's WebSocket accepts an options bag (headers) as the 3rd arg; the DOM lib type doesn't model it.
type RNWebSocketCtor = new (
  url: string,
  protocols?: string | string[],
  options?: { headers?: Record<string, string> }
) => WebSocket;

function asStreamEvent(m: Record<string, unknown>): HarnessStreamEvent | null {
  const t = m.type;
  if (t === 'coding_progress' && !CodingProgressSchema.safeParse(m.progress).success) return null;
  if (t === 'compaction' && m.phase !== 'start' && m.phase !== 'end') return null;
  if (t === 'retry' && !providerRetryFromFrame(m)) return null;
  if (t === 'attachment' && !ChatAttachmentSchema.safeParse(m.attachment).success) return null;
  if (t === 'decisions' && !DecisionSetSchema.safeParse(m.set).success) return null;
  if (t === 'accepted' && !HarnessStreamEventSchema.safeParse(m).success) return null;
  if (t === 'artifact' && !ArtifactSchema.safeParse(m.artifact).success) return null;
  if (
    typeof m.requestId === 'string' &&
    (t === 'compaction' || t === 'retry' || t === 'accepted' ||
      t === 'queue_state' ||
      t === 'session' ||
      t === 'approval_request' ||
      t === 'approval_resolved' ||
      t === 'coding_progress' ||
      t === 'delta' ||
      t === 'done' ||
      t === 'error' ||
      t === 'tool_call' ||
      t === 'artifact' || t === 'attachment' || t === 'decisions' ||
      t === 'code_result' ||
      t === 'clone_result' ||
      t === 'cancelled')
  ) {
    return m as unknown as HarnessStreamEvent;
  }
  return null;
}

// NOTE: this list is hand-maintained and NOT derived from HarnessResponseSchema. A kind added to
// the shared union but not here is dropped silently — the pending callback never fires and the
// caller hangs until its timeout, which is exactly how `attention` shipped broken (#320).
function asResponse(m: Record<string, unknown>): HarnessResponse | null {
  const k = m.kind;
  if (
    typeof m.requestId === 'string' &&
    (k === 'control' ||
      k === 'models' ||
      k === 'usage' ||
      k === 'commands' ||
      k === 'ask' ||
      k === 'briefing' ||
      k === 'journal' ||
      k === 'repos' ||
      k === 'prs' ||
      k === 'config' ||
      k === 'transcription' ||
      k === 'file-upload' || k === 'attachment-read' ||
      k === 'video-upload' ||
      k === 'automations' ||
      k === 'provider-accounts' ||
      k === 'workspaces' ||
      k === 'workspace-io' ||
      k === 'recall' ||
      k === 'incident' ||
      k === 'attention')
  ) {
    return m as unknown as HarnessResponse;
  }
  return null;
}

const DEFAULT_FIRST_TOKEN_TIMEOUT = 30_000;
const CODE_FIRST_TOKEN_TIMEOUT = 90_000; // coding turns can plan for a while before the first tool call
// Incident report (#314): how long to wait for the daemon's ack, and how much of the diag ring
// to ship. The merge is instant on the Mac, so the ack is fast; the tail is bounded so a long
// session's ring can't bloat the frame (the wire schema caps it at 400).
const INCIDENT_ACK_TIMEOUT = 15_000;
const DIAG_INCIDENT_TAIL = 200;
// Auto-incident guardrails (#314 step 5): a whole ledger rides on every incident, so ONE report
// captures a whole burst — file at most this many per client lifetime, no more than one per gap.
// Filing only writes a diagnostic bundle (no remediation), so the risk is spam, not the storm.
const AUTO_INCIDENT_MIN_GAP_MS = 5 * 60 * 1000;
const AUTO_INCIDENT_MAX_PER_SESSION = 3;

// The room server pings every 15s and terminates a socket that doesn't answer.
// React Native's WebSocket doesn't reliably auto-pong protocol pings, so we send a
// tiny app-level keepalive well under that window — the server marks a socket alive
// on ANY inbound frame. Without this the phone gets reaped every ~15-30s and flaps.
const KEEPALIVE_MS = 10_000;
// Treat the socket as half-open (and force a fresh dial) after this many keepalives go
// unanswered — but only once we've seen at least one echo, so an older server that doesn't
// echo (or a genuinely idle chat) is never falsely reconnected. 3 × 10s ≈ 30s of silence.
const DEAD_AFTER_KEEPALIVES = 3;
// A socket that has produced NO inbound frame for this long is treated as dead even while
// `status` still reads 'open' — the signature of an iOS background freeze, which suspends
// our timers so no `onclose` ever fires. A healthy socket echoes a keepalive every ~10s
// (server replies within ~200ms), so 15s means we've missed more than a full round. Used
// on foreground-resume and before a send, so the user never types onto a frozen corpse.
const STALE_INBOUND_MS = KEEPALIVE_MS + 5_000;
// Rolling in-memory diagnostics log cap (dev transparency panel).
const DIAG_LOG_MAX = 300;
// A run of more than this many consecutive keepalive/pong events is collapsed to one summary
// line in a shipped incident — healthy heartbeat is the bulk of the ring and drowns the events
// a reader actually needs. Anomalies survive: a `suspend`/`close`/`send` breaks the run, and a
// keepalive/pong imbalance (stale socket) shows in the summary's counts.
const HEARTBEAT_COLLAPSE_MIN = 4;
const HEARTBEAT_KINDS: ReadonlySet<RoomDiagKind> = new Set(['keepalive', 'pong']);

/** Collapse runs of >{@link HEARTBEAT_COLLAPSE_MIN} consecutive keepalive/pong events into one
 *  summary event, so a shipped incident isn't mostly healthy heartbeat. The summary keeps the
 *  keepalive and pong counts (an imbalance = a stale socket, still visible) and the span; any
 *  other kind — a `suspend`, `close`, `send` — breaks the run and is kept verbatim, so the
 *  context around a real event survives. Time order in, time order out. Pure (exported for test). */
export function collapseHeartbeats(events: readonly RoomDiagEvent[]): RoomDiagEvent[] {
  const out: RoomDiagEvent[] = [];
  for (let i = 0; i < events.length; ) {
    if (!HEARTBEAT_KINDS.has(events[i]!.kind)) {
      out.push(events[i]!);
      i++;
      continue;
    }
    let j = i;
    let keepalive = 0;
    let pong = 0;
    while (j < events.length && HEARTBEAT_KINDS.has(events[j]!.kind)) {
      if (events[j]!.kind === 'pong') pong++;
      else keepalive++;
      j++;
    }
    if (j - i > HEARTBEAT_COLLAPSE_MIN) {
      const first = events[i]!;
      const secs = Math.round((events[j - 1]!.at - first.at) / 1000);
      out.push({
        at: first.at,
        kind: 'keepalive',
        detail: `${keepalive} keepalive / ${pong} pong over ${secs}s (healthy heartbeat collapsed)`,
      });
    } else {
      for (let k = i; k < j; k++) out.push(events[k]!);
    }
    i = j;
  }
  return out;
}

const MAX_RECONNECT_ATTEMPTS = 6;
const SEND_CONTROL_TIMEOUT_MS = 10_000;

// How long a "gave up" request (timeout or disconnect) stays recoverable before we
// truly forget it. The daemon keeps running `claude -p` independent of the phone's
// socket (only an explicit `cancel` stops it), and the room's registry forwards by
// last-writer-wins — so a request that outlives a screen-lock/reconnect still
// reaches whichever socket is live when its reply is sent. A push notification on
// completion would be the complete fix for the "phone was fully offline right when
// the reply landed" gap this can't cover, but that needs the paid Apple Developer
// Program (not yet enrolled) — this client-side grace window is the interim. Kept in
// lockstep with the relay's replay TTL (apps/api registry `DEFAULT_TTL_MS`) so a turn
// stays replayable exactly as long as we keep waiting for it.
const LOST_GRACE_MS = 30 * 60 * 1000;

// The stuck-turn watchdog (#505). A turn that is still subscribed but has heard nothing for
// this long is asked about again: the computer replays whatever it logged after our last frame,
// the final one included, or confirms the turn is still running. Without it a reply whose last
// frame was lost while the socket stayed open (a relay 502) showed as running until the app was
// reopened. Long silences are normal mid-build, so asking has to be harmless, and it is: a pull
// never re-runs anything.
const SILENT_PROBE_MS = 2 * 60 * 1000;
// A turn already marked interrupted is waiting on a pull, so it is asked again sooner.
const LOST_PROBE_MS = 45 * 1000;
// A pull that got no answer stops blocking the next one after this long. It used to block until
// the socket closed, which on a half-working relay was never.
const PULL_RETRY_MS = 20 * 1000;
// A finished turn is replayed as soon as it is asked about, ending included. An ending that
// comes later than these is the turn finishing by itself, which is not worth an incident.
const PROBE_ANSWER_MS = PULL_RETRY_MS;
// The computer answers `running` for a live turn. A replay can carry an older receipt like
// that, with the ending right behind it.
const REPLAY_BURST_MS = 2 * 1000;

export type ProviderSwitchFields = {
  provider: ComputerProvider;
  handoff?: import('@lucidity/shared').ProviderHandoff;
};

export function makeMobileCodeRequest(input: {
  id: string; repoId: string; prompt: string; resume?: string; mode?: WorkspaceMode;
  expectedBranch?: string; images?: Parameters<typeof attachmentPayload>[0]; workerId?: string;
  afterRequestId?: string; switchTo?: ProviderSwitchFields;
  reply?: import('./codeMessageReply').CodeReplyDraft; revision?: string;
}): CodeRequest {
  return {
    id: input.id, stream: true, kind: 'code', repoId: input.repoId, prompt: input.prompt,
    resume: input.resume, mode: input.mode, expectedBranch: input.expectedBranch,
    ...attachmentPayload(input.images), workerId: input.workerId, queue: true,
    afterRequestId: input.afterRequestId, ...input.switchTo,
    ...(input.reply?.source ? { replyTo: input.reply.source } : {}),
    expectedConversationRevision: input.reply?.scope.revision ?? input.revision,
  };
}

export class LucidRoomClient {
  private computerPresence: ComputerPresence | null = null;
  private controlWaiters = new Set<(error?: Error) => void>();
  private workspaceListeners = new Set<(snapshot: WorkspaceUpdateSnapshot, computerId: string) => void>();
  private turnScopes = new Map<string, TurnScope>();
  // Stream frames carry only the request ID. Remember its computer across a pairing change.
  private readonly codeComputers = new Map<string, string>();
  private readonly codeRecoveryScopes = new Map<string, BoundCodeRecovery>();
  private codeHistoryListeners = new Set<(scope: TurnScope) => void>();
  subscribeCodeHistory(listener: (scope: TurnScope) => void): () => void {
    this.codeHistoryListeners.add(listener);
    return () => { this.codeHistoryListeners.delete(listener); };
  }
  subscribeWorkspaces(listener: (snapshot: WorkspaceUpdateSnapshot, computerId: string) => void): () => void {
    this.workspaceListeners.add(listener);
    return () => { this.workspaceListeners.delete(listener); };
  }
  availability(feature = 'ask', provider?: ComputerProvider, readOnly = false) {
    return computerAvailability(
      readOnly && this.computerPresence ? { ...this.computerPresence, readOnly: false } : this.computerPresence,
      this.status === 'open' && !this.isSocketLikelyDead()
        ? 'online'
        : this.status === 'idle'
          ? 'checking'
          : 'offline',
      feature,
      provider
    );
  }
  getComputerPresence() {
    return this.computerPresence;
  }

  private ws: WebSocket | null = null;
  private foreground = true;
  private activityAnnounced = false;
  private lastInputAt = -Infinity;
  activity(state: DeviceActivity): void {
    if (state !== 'input') {
      this.foreground = state === 'foreground';
      this.lanReads?.setForeground(this.foreground);
    }
    if (this.status !== 'open' || !this.computerPresence?.automaticControl) return;
    if (state === 'input') {
      if (Date.now() - this.lastInputAt < 1000) return;
      this.lastInputAt = Date.now();
    }
    try { this.ws?.send(JSON.stringify({ type: 'client_activity', state })); }
    catch { this.recoverLink('activity send failed'); }
  }

  private sendRequest(payload: string): void {
    this.ws!.send(JSON.stringify(interactiveRoomRequest(JSON.parse(payload), this.computerPresence)));
  }
  private status: RoomStatus = 'idle';
  private readonly pending = new Map<string, AskCallbacks>();
  private readonly buffers = new Map<string, string>();
  // Highest per-turn `seq` the room has stamped that we've already processed. The
  // room buffers a turn's daemon→phone frames and REPLAYS them when our socket
  // rejoins mid-turn (#88); dropping any frame at or below this seq stops a replay
  // from doubling deltas or re-firing `done`. Cleared per request in `finish`.
  private readonly seenSeq = new Map<string, number>();
  private readonly codeReplays = new Map<string, TurnReplay<HarnessStreamEvent | null>>();
  private lastComputerId?: string;
  private computerEpoch = 0;
  private verifiedPresenceEpoch?: number;

  codeDeliveryScope() {
    return { connection: this.supervisor.epoch, computer: this.computerEpoch, ready: this.status === 'open' && this.daemonConnected };
  }

  pairedCodeWriteState(fallback?: CodeReadScope) {
    const relayOpen = this.status === 'open' && !this.isSocketLikelyDead();
    const fresh = this.verifiedPresenceEpoch === this.supervisor.epoch;
    const relayReady = relayOpen && fresh && this.daemonConnected;
    const owner = this.opts.indicatorScope;
    const presence = this.computerPresence;
    if (!this.foreground || this.closedByUser || this.refused || !owner || presence?.computer === null)
      return { relayReady: false };
    const computerId = presence?.computer?.id ?? fallback?.computerId;
    const protocol = presence?.runtime?.protocol ?? (fallback?.computerId === computerId ? fallback?.protocol : undefined);
    const scope = computerId && protocol ? { ...owner, computerId, protocol } : undefined;
    // During a relay outage the Mac still checks the last tenure it was told about.
    const tenure = (!relayOpen || fresh) && !this.yielded && presence?.readOnly === false && presence.deviceId &&
      presence.controllerId === presence.deviceId ? presence.controlRevision : undefined;
    return { scope, tenure, relayReady };
  }
  readonly codeReadRoutes = new CodeReadRoutes();
  codeConnectionInput(scope: { accountId: string; deviceId: string; computerId?: string }): CodeConnectionInput {
    const owner = this.opts.indicatorScope;
    if (this.closedByUser || owner?.accountId !== scope.accountId || owner?.deviceId !== scope.deviceId)
      return { identity: 'unknown', relay: 'unknown' };
    const relay = this.status === 'open' && !this.isSocketLikelyDead() ? 'connected'
      : this.status === 'connecting' ? 'reconnecting' : this.status === 'idle' ? 'unknown' : 'disconnected';
    if (this.refused) return { identity: 'revoked', relay };
    const presence = this.computerPresence;
    const matching = presence?.computer === null ? !scope.computerId
      : !presence?.computer?.id || presence.computer.id === scope.computerId;
    if (!matching) return { identity: 'unknown', relay };
    const fresh = relay === 'connected' && this.verifiedPresenceEpoch === this.supervisor.epoch;
    return {
      identity: 'current', relay,
      presence,
      presenceFresh: fresh,
      direct: scope.computerId ? this.codeReadRoutes.directEvidence({ ...scope, computerId: scope.computerId }) : undefined,
      sending: fresh && presence?.runtime && !presence.runtime.permissions.includes('coding') ? 'restricted' : undefined,
    };
  }
  private readonly lanReads?: MobileLanReads;
  private restoredLanScope?: CodeReadScope;

  restorePairedLanReads(scope?: CodeReadScope): boolean {
    const pairing = this.opts.pairedLan;
    if (!this.lanReads || !pairing || this.closedByUser) return false;
    if (!scope) {
      if (!this.restoredLanScope) return false;
      this.restoredLanScope = undefined;
      this.lanReads.bind();
      return true;
    }
    const current = this.computerPresence?.computer?.id;
    if (this.refused || this.yielded || scope.accountId !== pairing.accountId || scope.deviceId !== pairing.deviceId ||
        this.computerPresence?.computer === null || (current && current !== scope.computerId) ||
        (this.status === 'open' && this.daemonConnected)) return false;
    this.restoredLanScope = scope;
    this.lanReads.bind(scope);
    return true;
  }

  /** The relay cannot serve this computer now, but a paired LAN binding still can. */
  readsOnLanOnly() {
    if (this.restoredLanScope) {
      const grant = this.opts.pairedLan?.owner.granted();
      if (!grant || grant.current?.() === false || grant.expiresAt <= Date.now()) return false;
    }
    return !!this.lanReads?.bound && !(this.status === 'open' && this.daemonConnected && !this.isSocketLikelyDead());
  }

  readCode(request: CodeReadRequest, signal?: AbortSignal) {
    if (this.closedByUser) return Promise.resolve({ state: 'denied', reason: 'The connection is closed.' } as const);
    const relay = {
      pair: () => {
        if (this.status === 'open' && this.daemonConnected && this.verifiedPresenceEpoch === this.supervisor.epoch &&
            !this.isSocketLikelyDead())
          return { computerId: this.computerPresence?.computer?.id, protocol: this.computerPresence?.runtime?.protocol };
      },
      read: (read: CodeReadRequest, abort = signal) => this.readCodeOverRelay(read, abort),
    };
    return this.lanReads?.read(request, relay, signal) ?? this.codeReadRoutes.read(request, relay, signal);
  }

  private async readCodeOverRelay(read: CodeReadRequest, signal?: AbortSignal) {
    if (this.pending.has(read.id)) throw new Error('Request is already pending.');
    let abort: (() => void) | undefined;
    return new Promise<CodeReadResult>((resolve, reject) => {
      abort = () => { this.finish(read.id); reject(signal?.reason); };
      signal?.addEventListener('abort', abort, { once: true });
      this.enqueue(read, {
        onDelta: () => {}, onDone: () => {},
        modelRequestFailure: 'Could not read from your computer.',
        onError: message => reject(new Error(message)),
        onInterrupted: message => reject(new Error(message)),
        onGaveUp: () => reject(new Error('Could not read from your computer.')),
        onConfig: (config, meta) => meta.error ? reject(new Error(meta.error)) :
          resolve({ state: 'ready', value: { kind: 'config', requestId: read.id, config, ...meta } }),
        onWorkspaces: snapshot => resolve({ state: 'ready', value: { kind: 'workspaces', requestId: read.id, snapshot } }),
      }, CODE_FIRST_TOKEN_TIMEOUT, read.id);
    }).finally(() => { if (abort) signal?.removeEventListener('abort', abort); });
  }
  private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
  // Payloads kept so a request that lands while the daemon is mid-reconnect (room
  // replies with a retryable error) can auto-resend ONCE — self-healing.
  private readonly sent = new Map<string, { payload: string; timeoutMs?: number }>();
  private readonly retried = new Set<string>();
  // Requests the client gave up on (timeout or disconnect) but kept alive — see
  // `markLost`. Not deleted from `pending`/`buffers`/`sent` so a late-arriving real
  // reply can still land and correct the UI instead of being silently dropped.
  private readonly lost = new Set<string>();
  private readonly lostTimers = new Map<string, ReturnType<typeof setTimeout>>();
  // Turns with a `pull` (durable turn-log re-fetch) currently outstanding. Dedups concurrent
  // pulls, and routes an unrecoverable pull error to a settled cut-off reply (onGaveUp) rather
  // than a red error. Cleared on the turn's terminal frame and on a socket drop.
  private readonly pulling = new Map<string, number>();
  // When each subscribed turn last heard from the computer, and the watchdog's latest ask about
  // it, so a turn it rescues is reported instead of passing as a normal finish.
  private readonly heardAt = new Map<string, number>();
  private readonly probed = new Map<string, { at: number; runningAt?: number }>();
  private outbox: string[] = [];
  private closedByUser = false;
  private refused = false;
  private readonly supervisor = new ConnectionSupervisor(attempt =>
    Math.min(1000 * 2 ** attempt, 15_000) + Math.floor(Math.random() * 500));
  private opening?: ReturnType<typeof setTimeout>;
  private keepaliveTimer: ReturnType<typeof setInterval> | null = null;
  // Parked because another device holds the room (#221). Distinct from `closedByUser` because
  // `reconnect()` un-sets that one, and every automatic recovery path in here funnels through
  // reconnect — a park that any of them could clear would just restart the eviction duel. Only
  // an explicit `useHere()` (the toast's button, or the human sending a message) clears it.
  private yielded: DeviceYield | null = null;
  // — Diagnostics / liveness (dev transparency + half-open detection) —
  private readonly diagLog: RoomDiagEvent[] = [];
  private readonly counters: Record<string, number> = {};
  private lastInboundAt: number | null = null;
  private lastPongAt: number | null = null;
  private lastOpenAt: number | null = null;
  private lastCloseCode: number | null = null;
  // Keepalives sent since the last proof of life (any inbound frame). Drives the half-open
  // watchdog; reset to 0 on every inbound frame and on a fresh open.
  private keepalivesSinceProof = 0;
  // How many keepalive echoes we've ever seen — proves the server echoes, which is what
  // makes acting on "silence = dead" safe (vs. an older server that never echoes).
  private pongsSeen = 0;
  // Longest gap ever observed between inbound frames (ms) — a past-stall marker for the
  // diagnostics summary. Grows monotonically; a big value means the socket went quiet.
  private longestInboundGapMs = 0;
  // When the keepalive interval last actually fired. A gap far larger than KEEPALIVE_MS
  // between fires means the JS timers were suspended (backgrounded/locked) — the freeze
  // fingerprint we surface as a `suspend` diag event.
  private lastKeepaliveAt: number | null = null;
  // Server-pushed daemon presence, mirrored for the diagnostics snapshot.
  private daemonConnected = false;
  private daemonMachine: string | null = null;
  // Durable per-message ledger (#314). Survives relaunch, so a turn that was mid-flight when
  // the app was killed stays on record — the phone half of an incident bundle. Fed from the
  // same transition points that fire diag events; persistence is async and best-effort.
  private readonly recorder: FlightRecorder;
  // Auto-incident throttle state (#314 step 5): when the last auto-report went out, how many
  // this session, and which turns already triggered one — so a turn is never reported twice.
  private autoIncidentAt = 0;
  private autoIncidentCount = 0;
  private readonly autoIncidentReported = new Set<string>();

  constructor(private readonly opts: RoomClientOptions) {
    if (opts.pairedLan) this.lanReads = new MobileLanReads(this.codeReadRoutes, opts.pairedLan.owner);
    this.recorder = new FlightRecorder({ store: opts.recorderStore });
    void this.recorder.hydrate();
  }

  getStatus(): RoomStatus {
    return this.status;
  }

  /** True when `status` reads 'open' but the socket is almost certainly dead — no inbound
   *  frame for {@link STALE_INBOUND_MS} despite a server we've proven echoes. This is the
   *  background-freeze signature: iOS suspended our timers, the server reaped the socket,
   *  but no `onclose` fired so `status` is a stale 'open'. Gated on `pongsSeen` (like the
   *  keepalive watchdog) and on a socket that's been open a while, so a fresh open or a
   *  non-echoing server never false-positives. */
  private isSocketLikelyDead(): boolean {
    if (this.status !== 'open' || this.pongsSeen === 0) return false;
    const now = Date.now();
    if (this.lastOpenAt != null && now - this.lastOpenAt < STALE_INBOUND_MS) return false; // just opened
    return this.lastInboundAt != null && now - this.lastInboundAt > STALE_INBOUND_MS;
  }

  /** The socket we're on is a corpse — an iOS background-freeze left it reading 'open' with no
   *  `onclose`, or the half-open watchdog just proved it dead. Strand every in-flight turn as
   *  recoverable (exactly what a real `onclose` does) BEFORE {@link reconnect} detaches the stale
   *  socket — because detaching nulls its `onclose`, so `failAll` would otherwise never run and a
   *  turn caught mid-stream would hang 'streaming' forever: never marked interrupted, so the
   *  recovery pull never fires and the reply reads as a permanent spinner / "no reply" after
   *  unlocking. Mirrors the `onclose` path. Only called at genuine socket-death sites (never from
   *  `enqueue`/`pull`, which reconnect to SEND and mustn't strand the turn they just queued). */
  private strandInFlight(): void {
    this.pulling.clear();
    for (const replay of this.codeReplays.values()) replay.pause();
    this.dropProbes();
    this.failAll('');
  }

  /** Asks sent on a socket that is gone cannot be what recovers a turn. */
  private dropProbes(): void {
    for (const ask of this.probed.values()) ask.at = -Infinity;
  }

  /** A platform freeze can suppress close callbacks. Probe an apparently live socket
   * and preserve its turns if a frame arrives. Proven loss goes through normal recovery. */
  resumeForeground(): void {
    this.foreground = true;
    this.lanReads?.setForeground(true);
    // A parked client stays parked: picking the phone up is not the same as asking for the
    // room, and if both devices reclaimed on foreground they'd trade it back and forth.
    if (this.closedByUser || this.yielded || this.refused) return;
    this.diag('foreground');
    if (this.status !== 'open') {
      this.strandInFlight();
      if (!this.supervisor.dialing) this.reconnect();
      return;
    }
    if (this.isSocketLikelyDead()) {
      const gap = Math.round((Date.now() - (this.lastInboundAt ?? Date.now())) / 1000);
      this.recoverLink(`foreground: ${gap}s since inbound`);
      return;
    }
    const socket = this.ws;
    if (!socket || this.supervisor.wakePending) return;
    this.activity('foreground');
    if (this.ws === socket)
      this.supervisor.probeWake(() => socket.send('{"t":"ka"}'), () => this.recoverLink('wake probe unanswered'));
  }

  private recoverLink(reason: string) {
    if (this.closedByUser || this.yielded || this.refused) return;
    this.diag('dead', reason);
    this.strandInFlight();
    this.reconnect();
  }

  /** Log the app going to the background, so a gap in the event log reads as
   *  `background … foreground` instead of an unexplained hole. No socket action — iOS
   *  freezes our timers regardless; `resumeForeground` owns the recovery on return. */
  noteBackground(): void {
    this.activity('background');
    this.diag('background');
    // The app is being suspended — persist the ledger now so a turn that was mid-flight
    // survives even if iOS kills us before the debounced save would have fired.
    this.flushRecorder();
  }

  /** A point-in-time view of the connection's internals — for the dev diagnostics panel. */
  snapshot(): RoomSnapshot {
    return {
      status: this.status,
      url: this.opts.url,
      daemonConnected: this.daemonConnected,
      machine: this.daemonMachine,
      attempt: this.supervisor.attempts,
      closeCode: this.lastCloseCode,
      pending: this.pending.size,
      lost: this.lost.size,
      outbox: this.outbox.length,
      lastInboundAt: this.lastInboundAt,
      lastPongAt: this.lastPongAt,
      lastOpenAt: this.lastOpenAt,
      keepalivesSinceProof: this.keepalivesSinceProof,
      pongsSeen: this.pongsSeen,
      longestInboundGapMs: this.longestInboundGapMs,
      lastTurnDropped: this.lastTurnDropped(),
      yielded: this.yielded,
      counters: { ...this.counters },
    };
  }

  /** Whether the most recent prompt turn ended abandoned — settled `lost`/`timeout` after its
   *  grace window with no reply — *on the socket we're connected over now*. This is the drop a
   *  green (socket + daemon) dot can't reflect: the connection is healthy, but a reply the Mac may
   *  have finished never landed. Clears when a newer turn succeeds, since the ledger's last entry
   *  is then that newer turn.
   *
   *  It also has to clear on a reconnect, which is what the `lastOpenAt` gate is for. The ledger is
   *  persisted, so an ungated check leaves one drop staining the dot across relaunches and
   *  takeovers — amber over a socket that is provably fine, with nothing on screen to say why,
   *  since `connStateOf` doesn't read this and shows no toast. A drop older than this socket
   *  belongs to a connection that has since been replaced: it's history, and the diagnostics panel
   *  still lists it. */
  private lastTurnDropped(): boolean {
    const turns = this.recorder.list();
    const latest = turns[turns.length - 1];
    if (!latest || latest.endedAt == null) return false;
    if (latest.state !== 'lost' && latest.state !== 'timeout') return false;
    return this.lastOpenAt != null && latest.endedAt >= this.lastOpenAt;
  }

  /** The rolling connection-event log (oldest first), capped at DIAG_LOG_MAX. */
  getDiagLog(): readonly RoomDiagEvent[] {
    return this.diagLog;
  }

  /** The durable per-message ledger (#314), oldest first — for the diagnostics panel and
   *  the incident bundle. Every prompt turn's full lifecycle, keyed by its `requestId`. */
  getLedger(): readonly TurnRecord[] {
    return this.recorder.list();
  }

  /** Persist the ledger now (best-effort) — on background and before teardown, so a turn
   *  that was mid-flight survives the app being killed right after. */
  flushRecorder(): void {
    void this.recorder.flush();
  }

  /**
   * Ship the flight recorder to the Mac (#314, step 4). Sends an `incident` request carrying the
   * full ledger + the current snapshot + the tail of the diag ring; the daemon joins it to its
   * turn log, runs the invariant detectors, and writes a bundle to `~/.lucidity/incidents`, then
   * acks with the class it found. This is the "Send incident to Mac" button: bug → tap → then, in
   * Claude Code, "look at the last incident". `focusRequestId` points the bundle at a specific
   * turn; `reason` records why it was raised. Persist the ledger first so what's on disk matches
   * what we send.
   */
  sendIncident(
    handlers: {
      onAck: (ack: { written: boolean; path?: string; summary?: string }) => void;
      onError?: (message: string) => void;
    },
    opts?: { focusRequestId?: string; reason?: string }
  ): void {
    this.flushRecorder();
    const snap = this.snapshot();
    this.enqueue(
      {
        kind: 'incident',
        ledger: this.recorder.list(),
        snapshot: {
          status: snap.status,
          daemonConnected: snap.daemonConnected,
          keepalivesSinceProof: snap.keepalivesSinceProof,
          pongsSeen: snap.pongsSeen,
          lastInboundAt: snap.lastInboundAt,
          longestInboundGapMs: snap.longestInboundGapMs,
          url: snap.url,
        },
        diag: this.incidentDiag(opts?.focusRequestId),
        perf: perf.read(),
        ...(opts?.focusRequestId ? { focusRequestId: opts.focusRequestId } : {}),
        ...(opts?.reason ? { reason: opts.reason } : {}),
      },
      {
        onDelta: () => {},
        onDone: () => {},
        // A drop/timeout before the ack (e.g. the Mac isn't in the room) surfaces as an error.
        onError: handlers.onError ?? (() => {}),
        onInterrupted: handlers.onError,
        onIncident: handlers.onAck,
      },
      INCIDENT_ACK_TIMEOUT
    );
  }

  /**
   * Ship a voice-diagnostics capture ("Speak & Diagnose"). Like `sendIncident`, a one-shot request
   * the daemon answers with a single ack (not a stream) after writing the bundle + WAV under
   * `~/.lucidity/voice-diag`. `enqueue` stamps the `id`; the payload is everything else on the wire.
   */
  sendVoiceDiag(
    payload: Omit<VoiceDiagReportRequest, 'id' | 'senderKind' | 'stream' | 'kind'>,
    handlers: {
      onAck?: (ack: { written: boolean; path?: string }) => void;
      onError?: (message: string) => void;
    } = {}
  ): void {
    this.enqueue(
      { kind: 'voice-diag', ...payload },
      {
        onDelta: () => {},
        onDone: () => {},
        onError: handlers.onError ?? (() => {}),
        onInterrupted: handlers.onError,
        onVoiceDiag: handlers.onAck,
      },
      INCIDENT_ACK_TIMEOUT
    );
  }

  /**
   * Full-auto incident (#314 step 5): a turn just settled badly (abandoned as a cut-off, or
   * answered from a fresh memoryless session), so file an incident with no tap. The daemon does
   * the classifying + detector run; the phone only decides "this is worth a look" and ships the
   * evidence. Guarded hard, because auto-anything on this socket has bitten before (the reconnect
   * storm): only real prompt turns, only when the Mac can actually receive it, once per turn, and
   * capped per session — one report carries the whole ledger, so a burst still files just one.
   */
  private maybeAutoIncident(requestId: string, why: string): void {
    if (this.opts.autoIncident === false) return;
    if (!this.recorder.get(requestId)) return; // not a tracked prompt turn (e.g. the incident send itself)
    if (this.autoIncidentReported.has(requestId)) return; // this turn already triggered one
    if (!this.daemonConnected) return; // can't deliver right now — a manual tap later still can
    if (this.autoIncidentCount >= AUTO_INCIDENT_MAX_PER_SESSION) return;
    const now = Date.now();
    if (now - this.autoIncidentAt < AUTO_INCIDENT_MIN_GAP_MS) return;
    this.autoIncidentReported.add(requestId);
    this.autoIncidentAt = now;
    this.autoIncidentCount += 1;
    this.diag('auto-incident', why, requestId);
    this.sendIncident(
      { onAck: () => {}, onError: () => {} },
      { focusRequestId: requestId, reason: `auto: ${why}` }
    );
  }

  /**
   * The diag events to ship with an incident. Always the recent tail; plus — so a focus turn
   * that's minutes old isn't invisible when its own send/lost/pull/recover events have aged past
   * the tail (#178) — every still-retained event that either carries the focus id or falls inside
   * the focus turn's window (which pulls in the interleaved background/suspend/close context that
   * actually explains the failure). Runs of healthy keepalive/pong are then collapsed so the real
   * events aren't drowned. Deduped, time-ordered, bounded by what the ring still holds.
   */
  private incidentDiag(focusRequestId?: string): RoomDiagEvent[] {
    const tail = this.diagLog.slice(-DIAG_INCIDENT_TAIL);
    let events: RoomDiagEvent[] = tail;
    const rec = focusRequestId ? this.recorder.get(focusRequestId) : undefined;
    if (rec) {
      const from = rec.startedAt;
      const to = rec.endedAt ?? rec.updatedAt;
      const inTail = new Set(tail);
      const focusSlice = this.diagLog.filter(
        (e) => !inTail.has(e) && (e.requestId === focusRequestId || (e.at >= from && e.at <= to))
      );
      if (focusSlice.length > 0) events = [...focusSlice, ...tail].sort((a, b) => a.at - b.at);
    }
    return collapseHeartbeats(events);
  }

  private diag(kind: RoomDiagKind, detail?: string, requestId?: string): void {
    this.counters[kind] = (this.counters[kind] ?? 0) + 1;
    const e: RoomDiagEvent = { at: Date.now(), kind, detail, ...(requestId ? { requestId } : {}) };
    this.diagLog.push(e);
    if (this.diagLog.length > DIAG_LOG_MAX) this.diagLog.shift();
    this.opts.onDiag?.(e);
  }

  connect(): Promise<void> { return this.dial(); }

  private async dial(canTakeover?: () => boolean): Promise<void> {
    if (this.closedByUser || this.yielded || this.refused || this.ws) return;
    const epoch = this.supervisor.begin();
    if (epoch === undefined) return;
    this.opening = setTimeout(() => {
      if (!this.supervisor.current(epoch) || !this.supervisor.dialing) return;
      this.detachSocket();
      this.scheduleReconnect();
    }, 15_000);
    this.diag('connect');
    this.setStatus('connecting');
    let token: string | null = null;
    let proof: string | undefined;
    try {
      token = await this.opts.getToken();
      if (token) proof = await this.opts.getInstallationProof?.();
    } catch {
      // fall through with no token → the room rejects and we surface it via onClose
    }
    if (!this.supervisor.current(epoch) || this.closedByUser || this.yielded) return;

    const makeSocket =
      this.opts.socketFactory ??
      ((url: string, options?: { headers?: Record<string, string> }) =>
        new (WebSocket as unknown as RNWebSocketCtor)(url, undefined, options));
    let ws: WebSocket;
    try {
      ws = makeSocket(
        canTakeover?.() ? `${this.opts.url}&takeover=1` : this.opts.url,
        token ? { headers: { Authorization: `Bearer ${token}`, ...(proof ? { [DEVICE_INSTALLATION_PROOF_HEADER]: proof } : {}) } } : undefined
      );
    } catch {
      this.detachSocket();
      this.scheduleReconnect();
      return;
    }
    this.ws = ws;

    // Every handler below is guarded on `this.ws === ws`: once a socket is superseded (a
    // reconnect detached and replaced it) its late open/message/close events must not touch
    // shared state — a stray onclose nulling the live `this.ws` or stopping its keepalive is
    // exactly what turned one drop into a self-sustaining reconnect storm.
    ws.onopen = () => {
      if (this.ws !== ws || !this.supervisor.opened(epoch)) return;
      clearTimeout(this.opening);
      this.supervisor.ready();
      this.keepalivesSinceProof = 0;
      this.lastOpenAt = Date.now();
      this.diag('open');
      this.setStatus('open');
      this.activityAnnounced = false;
      this.lastInputAt = -Infinity;
      const out = this.outbox;
      this.outbox = [];
      for (const payload of out) ws.send(payload);
      // Everything queued while we were down is now on the wire — advance those turns
      // from `queued` to `sent` in the ledger.
      if (out.length) this.recorder.flushQueued();
      this.startKeepalive();
    };
    ws.onmessage = (e: WebSocketMessageEvent) => {
      if (this.ws !== ws) return;
      this.handleMessage(typeof e.data === 'string' ? e.data : String(e.data));
    };
    ws.onerror = () => {
      // onclose follows; nothing to do here.
    };
    ws.onclose = (e: WebSocketCloseEvent) => {
      if (this.ws !== ws) return; // a superseded/orphaned socket closing — leave live state alone
      this.ws = null;
      clearTimeout(this.opening);
      this.supervisor.retire();
      this.stopKeepalive();
      this.daemonConnected = false; // socket down → the Mac's presence in this room is unknown
      this.refused = e?.code === 4401 || e?.code === 4403 || e?.code === 4410;
      if (this.refused) {
        this.lanReads?.bind();
        this.codeReadRoutes.bind();
      }
      if (typeof e?.code === 'number') this.lastCloseCode = e.code;
      this.diag('close', typeof e?.code === 'number' ? String(e.code) : undefined);
      // Quietly end any in-flight turns on a drop — the connection toast now owns all
      // disconnect messaging, so no red "Disconnected from Lucid." line in the transcript.
      // They stay recoverable: a late event within the grace window still revives them.
      // Any outstanding pulls died with the socket; clear the guard so the reconnect can
      // re-issue them.
      this.pulling.clear();
      for (const replay of this.codeReplays.values()) replay.pause();
      this.dropProbes();
      this.failAll('');
      if (typeof e?.code === 'number') this.opts.onClose?.(e.code);
      // `yielded`: the close we were just told to expect — another device has the room, so
      // redialling would only evict it and start the duel again.
      if (this.closedByUser || this.yielded || this.refused) {
        this.setStatus('closed');
        return;
      }
      this.scheduleReconnect();
    };
  }

  /** Send a tiny keepalive on an interval so the server's heartbeat never reaps us.
   *  The frame has no `id`/`kind`: the server marks the socket alive and the daemon
   *  drops it as an unrecognized request. */
  private startKeepalive(): void {
    this.stopKeepalive();
    this.lastKeepaliveAt = null; // fresh socket — don't inherit the previous one's clock
    this.keepaliveTimer = setInterval(() => {
      if (!this.ws || this.status !== 'open' || this.supervisor.wakePending) return;
      // Timer-suspension fingerprint: if this fire is far later than KEEPALIVE_MS after the
      // previous one, the JS event loop was frozen (backgrounded/locked). Surface it so the
      // tell-tale multi-minute hole in the keepalive log reads as an explicit
      // "resumed after Ns suspended" instead of an unexplained gap.
      const now = Date.now();
      if (this.lastKeepaliveAt != null && now - this.lastKeepaliveAt > KEEPALIVE_MS * 2) {
        this.diag(
          'suspend',
          `resumed after ${Math.round((now - this.lastKeepaliveAt) / 1000)}s suspended`
        );
      }
      this.lastKeepaliveAt = now;
      this.probeQuietTurns(now);
      // Half-open watchdog: if the server has proven it echoes (pongsSeen > 0) yet a run of
      // our keepalives has gone unanswered with no other inbound, the socket is dead in a
      // way iOS never surfaced as a close — force a fresh dial instead of sitting wedged
      // reading 'open'. Guarded on pongsSeen so a non-echoing/older server (or an idle chat
      // that legitimately has no inbound) is never falsely reconnected.
      if (this.pongsSeen > 0 && this.keepalivesSinceProof >= DEAD_AFTER_KEEPALIVES) {
        this.recoverLink(`${this.keepalivesSinceProof} keepalives unanswered`);
        return;
      }
      try { this.ws.send('{"t":"ka"}'); }
      catch { this.recoverLink('keepalive send failed'); return; }
      this.keepalivesSinceProof++;
      this.diag('keepalive');
    }, KEEPALIVE_MS);
  }

  private stopKeepalive(): void {
    if (this.keepaliveTimer) {
      clearInterval(this.keepaliveTimer);
      this.keepaliveTimer = null;
    }
  }

  /** Auto-reconnect with capped backoff — forever. After MAX_RECONNECT_ATTEMPTS misses
   *  we surface the degraded 'closed' state (the UI offers a Retry affordance), but we
   *  KEEP retrying at the capped interval so the socket self-heals the moment the
   *  network/server returns. A dropped connection must never become permanently dead —
   *  that was the "Can't reach Lucid" that stuck until a manual retry. */
  private scheduleReconnect(): void {
    if (this.closedByUser || this.yielded || this.refused || this.supervisor.waiting) return;
    // 'connecting' → passive spinner while we're still within the fast retries;
    // 'closed' → degraded (show Retry) once we've missed enough, but we keep trying.
    const attempt = this.supervisor.attempts;
    const delay = this.supervisor.retryAfter(() => void this.connect());
    if (delay === undefined) return;
    this.setStatus(attempt >= MAX_RECONNECT_ATTEMPTS ? 'closed' : 'connecting');
    this.diag('reconnect', `#${attempt + 1} in ${delay}ms`);
  }

  /** Send a streamed ask. Pass `resume` (a prior Claude session id) to continue that thread,
   *  and `images` (base64 vision inputs) to attach photos to the question. */
  ask(
    prompt: string,
    cb: AskCallbacks,
    resume?: string,
    images?: Parameters<typeof attachmentPayload>[0],
    afterRequestId?: string,
    /** A conversation moving to the other provider: which one, and what it carries over. */
    switchTo?: ProviderSwitchFields
  ): string {
    return this.enqueue(
      { kind: 'ask', prompt, resume, ...attachmentPayload(images), queue: true, afterRequestId, ...switchTo },
      cb
    );
  }

  /** The caller persists this ID and payload before sending. Replays use the same
   * durable queue entry, and this tool-free turn cannot create partial projects. */
  planProject(
    id: string,
    prompt: string,
    projectPlan: import('@lucidity/shared').ProjectPlanningContext,
    cb: AskCallbacks
  ): string {
    if (!this.availability('project-plan').canSend) {
      queueMicrotask(() => cb.onError('Update Lucidity on your computer to process project requests.'));
      return id;
    }
    if (this.pending.has(id)) {
      this.pending.set(id, cb);
      this.pull(id, 0, cb);
      return id;
    }
    this.seenSeq.delete(id);
    return this.enqueue({ kind: 'ask', prompt, projectPlan, queue: true }, cb, 150_000, id);
  }

  /** Independent planning turn, with no chat history or task-writing tools. */
  planDay(id: string, prompt: string, dayPlan: import('@lucidity/shared').DayPlanningContext, cb: AskCallbacks, provider?: ComputerProvider): string {
    return this.enqueue({ kind: 'ask', prompt, dayPlan, provider }, cb, 125_000, id);
  }

  /** Request today's briefing (streamed). Returns the request id. */
  briefing(cb: AskCallbacks): string {
    return this.enqueue({ kind: 'briefing' }, cb);
  }

  /** Ask Lucid to code in an allowlisted repo (M7). Slower, so a longer first-token
   *  timeout. Pass `resume` (a prior Claude session id) to continue that repo session,
   *  `mode` to run in the repo's checkout rather than a worktree, and `expectedBranch` so
   *  the daemon can refuse the turn if the checkout has since moved elsewhere (#121). */
  code(
    repoId: string,
    prompt: string,
    cb: AskCallbacks,
    resume?: string,
    mode?: WorkspaceMode,
    expectedBranch?: string,
    images?: (HarnessImage & { video?: { id: string }; file?: HarnessFile; upload?: { fileId: string }; imageUpload?: { fileId: string } })[],
    /** The worktree this turn belongs to. Absent → the repository's main session. */
    workerId?: string,
    afterRequestId?: string,
    switchTo?: ProviderSwitchFields,
    /** A saved message keeps its id across attempts, so the computer runs it once. */
    id?: string,
    reply?: import('./codeMessageReply').CodeReplyDraft
  ): string {
    if (reply && (!reply.source || !this.availability('message-replies').canSend ||
        this.computerPresence?.computer?.id !== reply.scope.computer ||
        repoId !== reply.scope.repoId || workerId !== reply.scope.workerId || (!workerId && mode !== 'in-place'))) {
      queueMicrotask(() => cb.onError('Reconnect the original workspace or update Lucidity to send this reply. Your reference is kept.'));
      return id ?? uuidv7();
    }
    return this.sendCodeRequest(makeMobileCodeRequest({
      id: id ?? uuidv7(), repoId, prompt, resume, mode, expectedBranch, images, workerId, afterRequestId, switchTo, reply,
    }), cb);
  }

  sendCodeRequest(request: CodeRequest, cb: AskCallbacks): string {
    if (this.foreignCodeTurn(request.id)) {
      queueMicrotask(() => cb.onError('This message belongs to another computer.', undefined, 'unsent'));
      return request.id;
    }
    return this.enqueue(request, cb, CODE_FIRST_TOKEN_TIMEOUT, request.id);
  }

  /** Clone a repo from a git URL (#78). Streams progress via `onDelta`; `onCloneResult`
   *  fires with the new repo id, then `onDone`. Slower, so a longer first-token timeout. */
  clone(url: string, cb: AskCallbacks): string {
    return this.enqueue({ kind: 'clone', url }, cb, CODE_FIRST_TOKEN_TIMEOUT);
  }

  /** Fetch the daemon's allowlisted repos, for the repo picker. */
  listRepos(cb: (repos: RepoRow[]) => void): void {
    this.enqueue(
      { kind: 'repos' },
      { onDelta: () => {}, onDone: () => {}, onError: () => {}, onRepos: cb }
    );
  }

  /** Fetch the open PRs for a repo (Code tab PR chip + repo-wide list). `mode` tells the daemon
   *  which branch to match for the "this session" PR. Buffered reply → `cb`; on failure/timeout
   *  the daemon's `error` (or nothing) comes back and the caller just shows no chip. */
  listPrs(repoId: string, mode: WorkspaceMode | undefined, cb: (result: PrsResult) => void): void {
    this.enqueue(
      { kind: 'prs', repoId, mode },
      { onDelta: () => {}, onDone: () => {}, onError: () => {}, onPrs: cb }
    );
  }

  listCommands(provider: 'claude' | 'codex', context?: import('@lucidity/shared').AgentCommandContext): Promise<AgentCommandOption[]> {
    const available = this.availability('commands', provider);
    if (this.status !== 'open' || !available.canSend)
      return Promise.reject(new Error(available.detail || 'Connect to Lucid to load commands.'));
    return new Promise((resolve, reject) => {
      this.enqueue(
        { kind: 'commands', provider, ...(context ? { context } : {}) },
        {
          onDelta: () => {},
          onDone: () => {},
          onError: (message) => reject(new Error(message)),
          onCommands: resolve,
        }
      );
    });
  }

  readUsage(provider: 'claude' | 'codex'): Promise<AiUsage> {
    const available = this.availability('usage', provider);
    if (!available.canSend)
      return Promise.reject(new Error(available.detail || 'Connect to Lucid to load usage.'));
    return new Promise((resolve, reject) => {
      this.enqueue({ kind: 'usage', provider }, {
        onDelta: () => {}, onDone: () => {},
        onError: (message) => reject(new Error(message)),
        onUsage: (value) => {
          const parsed = AiUsageSchema.safeParse(value);
          if (!parsed.success || parsed.data.provider !== provider)
            reject(new Error('Usage is unavailable.'));
          else resolve(parsed.data);
        },
      });
    });
  }

  listModels(provider: 'claude' | 'codex', context?: import('@lucidity/shared').AgentCommandContext, sessionId?: string): Promise<AgentModelOption[]> {
    if (this.status !== 'open')
      return Promise.reject(new Error('Reconnect to your computer to load models.'));
    return new Promise((resolve, reject) => {
      this.enqueue(
        { kind: 'models', provider, context, sessionId },
        {
          onDelta: () => {},
          onDone: () => {},
          onError: (message) => reject(new Error(message)),
          modelRequestFailure: 'Couldn’t load available models.',
          onModels: resolve,
        }
      );
    });
  }

  private control(
    payload:
      | { kind: 'progress-check'; targetId: string }
      | { kind: 'steer'; targetId: string; prompt: string }
      | { kind: 'queue-control'; targetId: string; action: 'cancel' | 'steer' | 'resume'; activeId?: string }
      | { kind: 'permission'; targetId: string; approvalId: string; decision: 'allow' | 'deny' },
    id = uuidv7(),
  ): Promise<void> {
    if (this.status !== 'open')
      return Promise.reject(new Error('Reconnect to Lucid before sending a live control.'));
    return new Promise((resolve, reject) => {
      this.enqueue(payload, {
        onDelta: () => {},
        onDone: () => {},
        onError: (message) => reject(new Error(message)),
        ...(payload.kind === 'queue-control' && payload.action === 'resume'
          ? { onInterrupted: () => reject(new Error('Your computer did not confirm. Check the queue before trying again.')) }
          : {}),
        onControl: (result) =>
          result.accepted ? resolve() : reject(new Error(result.message ?? 'The turn has ended.')),
      }, undefined, id);
    });
  }
  steer(targetId: string, prompt: string): Promise<string> {
    const id = uuidv7();
    return this.control({ kind: 'steer', targetId, prompt }, id).then(() => id);
  }
  controlQueued(targetId: string, action: 'cancel' | 'steer' | 'resume', activeId?: string): Promise<void> {
    return this.control({ kind: 'queue-control', targetId, action, activeId });
  }
  checkProgress(targetId: string): Promise<void> {
    return this.control({ kind: 'progress-check', targetId });
  }
  permission(targetId: string, approvalId: string, decision: 'allow' | 'deny'): Promise<void> {
    return this.control({ kind: 'permission', targetId, approvalId, decision });
  }

  readAttachment(command: AttachmentReadCommand): Promise<AttachmentReadResult> {
    // Observers may read files without taking send control.
    if (this.status !== 'open') return Promise.reject(new Error('Connect to your computer to download this attachment.'));
    return new Promise((resolve, reject) => {
      const failed = (message: string) => {
        queueMicrotask(() => this.finish(id));
        reject(new Error(message || 'Attachment download interrupted. Try again.'));
      };
      const id = this.enqueue({ kind: 'attachment-read', command }, {
        onDelta: () => {}, onDone: () => {}, onError: failed, onInterrupted: failed,
        onGaveUp: () => failed('Attachment download interrupted. Try again.'), onAttachmentRead: resolve,
      }, 30_000);
    });
  }

  uploadFile(command: FileUploadCommand): Promise<FileUploadReceipt> {
    const availability = this.availability('file-upload');
    if (!availability.canSend) return Promise.reject(new Error(availability.detail));
    return new Promise((resolve, reject) => {
      const failed = (message: string) => {
        // markLost installs its recovery timer after invoking onInterrupted.
        queueMicrotask(() => this.finish(id));
        reject(new Error(message || 'Upload interrupted.'));
      };
      const id = this.enqueue(
        { kind: 'file-upload', command },
        {
          onDelta: () => {},
          onDone: () => {},
          onError: failed,
          // The interruption text describes a reply, which an upload does not have.
          onInterrupted: () => failed('Upload interrupted.'),
          onGaveUp: () => failed('Upload interrupted.'),
          onFileUpload: resolve,
        },
        command.action === 'finish' ? 30_000 : 15_000,
      );
    });
  }

  uploadVideo(command: VideoUploadCommand): Promise<VideoUploadReceipt> {
    const availability = this.availability('video-upload');
    if (!availability.canSend) return Promise.reject(new Error(availability.detail));
    return new Promise((resolve, reject) => {
      const failed = (message: string) => {
        // markLost installs its recovery timer after invoking onInterrupted.
        queueMicrotask(() => this.finish(id));
        reject(new Error(message || 'Upload interrupted.'));
      };
      const id = this.enqueue(
        { kind: 'video-upload', command },
        {
          onDelta: () => {},
          onDone: () => {},
          onError: failed,
          // The interruption text describes a reply, which an upload does not have.
          onInterrupted: () => failed('Upload interrupted.'),
          onGaveUp: () => failed('Upload interrupted.'),
          onVideoUpload: resolve,
        },
        command.action === 'finish' ? 30_000 : 15_000,
      );
    });
  }

  /** Transcribe a complete recording on the paired computer without executing an action. */
  transcribe(
    audio: SpeechAudio,
    onTranscription: (transcript: SpeechTranscript) => void,
    onError: (message: string) => void
  ): string | null {
    const parsed = SpeechAudioSchema.safeParse(audio);
    if (!parsed.success) {
      queueMicrotask(() => onError('Use a supported audio recording under 10 MB.'));
      return null;
    }
    // The caller keeps the recording until this succeeds. Reconnect never submits it again.
    return this.enqueue(
      { kind: 'transcribe', audio: parsed.data },
      { onDelta: () => {}, onDone: () => {}, onError, onTranscription },
      SPEECH_REQUEST_TIMEOUT_MS
    );
  }

  /** Read durable jobs and results from the paired computer. */
  automations(
    options: { jobId?: string; runId?: string; before?: string; limit?: number } = {}
  ): Promise<AutomationSnapshot> {
    return this.automationRequest({ kind: 'getAutomations', ...options });
  }

  manageAutomation(command: AutomationCommand): Promise<AutomationSnapshot> {
    return this.automationRequest({ kind: 'automation', command });
  }

  workspaces(command: import('@lucidity/shared').WorkspaceCommand): Promise<import('@lucidity/shared').WorkspaceSnapshot> {
    // The scoped read protocol accepts plain history only. Opens and cursor
    // reads retain their existing relay semantics.
    if (this.lanReads && command.action === 'history' && command.repoId &&
        Object.keys(command).every(key => ['action', 'repoId', 'revision', 'checkout', 'workerId'].includes(key))) {
      const { repoId, revision, workerId, checkout } = command;
      const history = { action: 'history' as const, repoId, ...(revision ? { revision } : {}) };
      const target = checkout && !workerId ? { ...history, checkout: true as const }
        : workerId && !checkout ? { ...history, workerId } : undefined;
      if (target) return this.readCode({ kind: 'workspaces', id: uuidv7(), command: target }).then(result => {
        if (result.state === 'ready' && result.value.kind === 'workspaces') return result.value.snapshot;
        throw new Error(result.state === 'denied' ? result.reason : 'Could not read history. Reconnect and retry.');
      });
    }
    const modelRequestFailure = command.action === 'model-settings' ? 'Couldn’t load conversation model settings.'
      : command.action === 'save-model-settings' ? 'Couldn’t confirm your model settings were saved. Reopen the picker to check.'
      : command.action === 'delivery-status' ? 'Could not read the saved delivery receipt. Reconnect and retry.'
      : undefined;
    return new Promise((resolve, reject) => {
      this.enqueue({ kind: 'workspaces', command }, {
        onDelta: () => {}, onDone: () => {}, onError: (message) => reject(new Error(message)),
        modelRequestFailure,
        onInterrupted: (message) => reject(new Error(message)),
        onGaveUp: () => reject(new Error('Could not read workspaces. Reconnect and retry.')),
        onWorkspaces: resolve,
      }, CODE_FIRST_TOKEN_TIMEOUT);
    });
  }

  workspaceIO(command: import('@lucidity/shared').WorkspaceIOCommand): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const failed = (message: string) => {
        // Shell recovery reads its workspace receipt, so it does not pull agent history.
        queueMicrotask(() => this.finish(id));
        reject(new Error(message));
      };
      const id = this.enqueue({ kind: 'workspace-io', command }, {
        onDelta: () => {}, onDone: () => {}, onError: failed,
        onInterrupted: failed, onWorkspaceIO: resolve,
      }, 10_000);
    });
  }

  recall(command: import('@lucidity/shared').RecallCommand): Promise<import('@lucidity/shared').RecallResponse> {
    return new Promise((resolve, reject) => {
      this.enqueue({ kind: 'recall', command }, {
        onDelta: () => {}, onDone: () => {}, onError: message => reject(new Error(message)),
        onInterrupted: message => reject(new Error(message)), onGaveUp: () => reject(new Error('Reconnect your computer and read the source again.')),
        onRecall: resolve,
      }, CODE_FIRST_TOKEN_TIMEOUT);
    });
  }

  private automationRequest(request: {
    kind: string;
    [key: string]: unknown;
  }): Promise<AutomationSnapshot> {
    return new Promise((resolve, reject) => {
      this.enqueue(request, {
        onDelta: () => {},
        onDone: () => {},
        onError: (message) => reject(new Error(message)),
        onAutomations: (snapshot) => {
          const parsed = AutomationSnapshotSchema.safeParse(snapshot);
          if (parsed.success) resolve(parsed.data);
          else reject(new Error('Update Lucidity to read these automation results.'));
        },
      });
    });
  }

  /** Manage provider profiles on the selected paired computer. */
  providerAccounts(command: ProviderAccountCommand): Promise<ProviderAccountsView> {
    return new Promise((resolve, reject) => this.enqueue({ kind: 'provider-accounts', command }, {
      onDelta: () => {}, onDone: () => {}, onError: message => reject(new Error(message)),
      onProviderAccounts: resolve,
    }));
  }

  /** Read the daemon's current config for the Daemon Settings screen (buffered reply). */
  getConfig(cb: AskCallbacks['onConfig'], onError?: (m: string) => void): void {
    if (this.lanReads) {
      void this.readCode({ kind: 'getConfig', id: uuidv7() }).then(result => {
        if (result.state === 'ready' && result.value.kind === 'config') cb?.(result.value.config, result.value);
        else onError?.(result.state === 'denied' ? result.reason : 'Could not read computer settings.');
      }, error => onError?.(error instanceof Error && error.message ? error.message : 'Could not read computer settings.'));
      return;
    }
    this.enqueue(
      { kind: 'getConfig' },
      { onDelta: () => {}, onDone: () => {}, onError: onError ?? (() => {}), onConfig: cb }
    );
  }

  /** Fetch the Dashboard's attention board (#320). The daemon serves a recently-composed board
   *  from its cache; `refresh` forces it to write a new one, which is the pull-to-refresh
   *  gesture and costs a model turn. */
  attention(
    cb: AskCallbacks['onAttention'],
    opts: { refresh?: boolean } = {},
    onError?: (m: string) => void
  ): void {
    this.enqueue(
      { kind: 'attention', refresh: opts.refresh },
      { onDelta: () => {}, onDone: () => {}, onError: onError ?? (() => {}), onAttention: cb },
      // Composing a board is a full model turn, so it needs the slower deadline a code turn
      // gets — the default first-token timeout would give up while Lucid was still writing.
      CODE_FIRST_TOKEN_TIMEOUT
    );
  }

  /** Persist a config patch (Daemon Settings write). `restart` asks the daemon to relaunch so
   *  boot-wired changes take effect — set it only when the patch touches a restart field. The
   *  reply (via `onConfig`) carries the new config + `needsRestart`/`restarting` flags. */
  setConfig(
    patch: DaemonConfigPatch,
    restart: boolean,
    cb: AskCallbacks['onConfig'],
    onError?: (m: string) => void
  ): void {
    this.enqueue(
      { kind: 'setConfig', patch, restart },
      { onDelta: () => {}, onDone: () => {}, onError: onError ?? (() => {}), onConfig: cb }
    );
  }

  /** Ask the daemon to abort an in-flight turn. Raw fire-and-forget send — the daemon
   *  normally replies with a `cancelled` event that settles the turn. Prefer {@link stop},
   *  which ALSO settles the turn locally so a wedged run that never echoes `cancelled`
   *  can't leave the UI stuck. */
  cancel(requestId: string): void {
    if (!this.pending.has(requestId)) return;
    const payload = JSON.stringify({ id: uuidv7(), kind: 'cancel', targetId: requestId });
    if (this.ws && this.status === 'open') this.sendRequest(payload);
  }

  /**
   * The composer's stop button. Asks the daemon to abort; the provider still owns its writer
   * until the daemon acknowledges, so the subscription stays for the `cancelled` (or, if the
   * run had already finished, the replayed outcome).
   *
   * `orphan` covers a turn whose bubble still shows running while nothing here is listening
   * for it: its subscription was dropped, or a recovery pull went out and was never answered.
   * Stop used to return silently on those, a red button that did nothing. It now re-subscribes
   * with a fresh pull first, so the daemon's replay settles the turn, or the grace timer does
   * if the computer never answers.
   */
  stop(requestId: string, orphan?: { sinceSeq: number; cb: AskCallbacks; code?: CodeRecoveryScope }): void {
    if (orphan?.code && !this.currentCodeRecovery(orphan.code)) return;
    if (!this.pending.has(requestId)) {
      if (!orphan) return;
      this.pulling.delete(requestId);
      this.lost.delete(requestId);
      const timer = this.lostTimers.get(requestId);
      if (timer) clearTimeout(timer);
      this.lostTimers.delete(requestId);
      this.pull(requestId, orphan.sinceSeq, orphan.cb, orphan.code);
    }
    this.cancel(requestId);
  }

  private enqueue(body: Record<string, unknown>, cb: AskCallbacks, timeoutMs?: number, id = uuidv7()): string {
    const availability = this.availability(
      body.dayPlan ? 'day-plan' : body.kind === 'attachment-read' ? 'chat-attachments' : String(body.kind),
      sessionProvider(typeof body.resume === 'string' ? body.resume : undefined) ??
        (body.provider as ComputerProvider | undefined),
      body.kind === 'attachment-read' || passiveRoomRequest(body)
    );
    if (!availability.canSend) {
      queueMicrotask(() =>
        cb.onError(`${availability.title}. ${availability.detail}`, undefined, 'unsent')
      );
      return id;
    }
    if (body.queue === true && !this.availability('turn-queue').canSend) {
      queueMicrotask(() =>
        cb.onError('Update Lucidity on your computer to queue messages. This message was not sent.')
      );
      return id;
    }
    if (Array.isArray(body.uploadedFiles) && body.uploadedFiles.length && !this.availability('file-upload').canSend) {
      queueMicrotask(() => cb.onError('Update Lucidity on your computer to send uploaded files. This message was not sent.'));
      return id;
    }
    if (Array.isArray(body.uploadedImages) && body.uploadedImages.length && !this.availability('image-uploads').canSend) {
      queueMicrotask(() => cb.onError('Update Lucidity on your computer to send prepared images. This message was not sent.'));
      return id;
    }
    if (Array.isArray(body.files) && body.files.length && !this.availability('file-attachments').canSend) {
      queueMicrotask(() => cb.onError('Update Lucidity on your computer to send files. This message was not sent.'));
      return id;
    }
    this.pending.set(id, cb);
    this.buffers.set(id, '');
    if (body.kind === 'code') {
      this.watchCode(id, 0);
      if (typeof body.repoId === 'string') {
        this.turnScopes.set(id, { kind: 'code', repoId: body.repoId,
          workerId: typeof body.workerId === 'string' ? body.workerId : undefined,
          mode: body.mode === 'in-place' ? 'in-place' : 'worktree' });
        if (this.turnScopes.size > 1024) this.turnScopes.delete(this.turnScopes.keys().next().value!);
      }
    }
    this.heardAt.set(id, Date.now());
    this.armTimeout(id, timeoutMs);

    const payload = JSON.stringify({ id, stream: true, ...body });
    this.sent.set(id, { payload, timeoutMs });
    const kind = typeof body.kind === 'string' ? body.kind : undefined;
    this.diag('send', kind, id);
    // The client never queues fresh work itself; reconnection only pulls saved output. A saved
    // message is resent by the app's outbox, under the same id.
    if (!this.ws || this.status !== 'open' || this.isSocketLikelyDead()) {
      this.finish(id);
      queueMicrotask(() =>
        cb.onError(
          cb.modelRequestFailure ?? 'Connection changed. Your request was not queued. Review your draft before sending again.',
          undefined,
          'unsent'
        )
      );
      return id;
    }
    try {
      this.sendRequest(payload);
    } catch {
      this.finish(id);
      queueMicrotask(() =>
        cb.onError(
          cb.modelRequestFailure ?? 'The request could not be sent. Review your draft before sending again.',
          undefined,
          'unsent'
        )
      );
      return id;
    }
    // Ledger: record how the prompt actually left the phone (#314). The recorder ignores
    // untracked kinds (repos/prs/config), so only real prompt turns land in the window.
    if (kind) {
      const resume = typeof body.resume === 'string' ? body.resume : undefined;
      this.recorder.send(id, kind, 'socket', false, resume);
    }
    return id;
  }

  close(): void {
    this.closedByUser = true;
    this.lanReads?.close();
    this.codeReadRoutes.bind();
    for (const finish of this.controlWaiters) finish(new Error('Connection closed. Your draft is kept.'));
    this.flushRecorder(); // persist the ledger before the client is torn down
    this.stopKeepalive();
    for (const [id, cb] of this.pending) {
      if (this.codeReplays.has(id)) {
        this.finish(id);
        if (!this.codeRecoveryScopes.has(id)) cb.onInterrupted?.('Connection closed. Your draft is kept.');
      } else this.failModelRequest(id, cb);
    }
    this.clearAllTimers();
    this.detachSocket();
    this.setStatus('closed');
  }

  /**
   * Force a fresh dial — recovers even from a wedged `connecting` state (e.g. the
   * server restarted and the old socket never resolved). Detaches the stale
   * socket's handlers so its late events can't clobber the new connection.
   */
  reconnect(): void {
    this.redial();
  }

  private redial(canTakeover?: () => boolean): void {
    if (this.yielded && !canTakeover) return;
    this.yielded = null;
    this.closedByUser = false;
    this.refused = false;
    this.supervisor.ready();
    this.detachSocket();
    this.daemonConnected = false;
    for (const [id, replay] of this.codeReplays) {
      this.pulling.delete(id);
      replay.pause();
    }
    this.status = 'idle';
    void this.dial(canTakeover);
  }

  private detachSocket() {
    this.supervisor.retire();
    clearTimeout(this.opening);
    this.stopKeepalive();
    const stale = this.ws;
    this.ws = null;
    if (stale) {
      stale.onopen = null;
      stale.onmessage = null;
      stale.onerror = null;
      stale.onclose = null;
      try {
        stale.close();
      } catch {
        // ignore — already closing
      }
    }
  }

  /**
   * "Use Lucid on THIS device." Clears the park and dials with a takeover claim, so the relay
   * hands us the room even if another device is holding it — including a zombie socket it hasn't
   * reaped yet, which is why the claim exists at all (without it the button would look dead for
   * up to a heartbeat). The device that loses the room is told in-band and parks in turn, so the
   * two swap once and settle rather than fighting.
   */
  useHere(): void {
    if (this.status === 'open' && this.computerPresence?.automaticControl) { this.activity('input'); return; }
    this.redial(() => true);
  }

  setDeviceProfile(profile: import('@lucidity/shared').ControlDeviceProfile): void {
    const url = new URL(this.opts.url);
    url.searchParams.set('deviceName', profile.name);
    url.searchParams.set('deviceKind', profile.kind);
    this.opts.url = url.toString();
    try { if (this.status === 'open' && this.computerPresence?.devices) this.ws?.send(JSON.stringify({ type: 'client_hello', ...profile })); }
    catch { /* The next handshake carries the saved name after a socket closes. */ }
  }

  /** A Send gesture claims control, then waits for the relay to confirm it. */
  useHereForSend(signal: AbortSignal): Promise<void> {
    if (signal.aborted) return Promise.reject(new Error('Send cancelled. Your draft is kept.'));
    if (this.status === 'open' && this.computerPresence?.automaticControl) { this.activity('input'); return Promise.resolve(); }
    const computerId = this.computerPresence?.computer?.id;
    const deadline = Date.now() + SEND_CONTROL_TIMEOUT_MS;
    return new Promise((resolve, reject) => {
      const timeoutError = () => new Error('Could not take control. Your draft is kept. Try Send again.');
      const finish = (error?: Error) => {
        if (!this.controlWaiters.delete(finish)) return;
        clearTimeout(timer);
        signal.removeEventListener('abort', abort);
        if (error) reject(error);
        else if (Date.now() >= deadline) reject(timeoutError());
        else if (this.computerPresence?.computer?.id !== computerId)
          reject(new Error('Computer changed. Your draft is kept; review it before sending.'));
        else resolve();
      };
      const abort = () => finish(new Error('Send cancelled. Your draft is kept.'));
      const timer = setTimeout(() => finish(timeoutError()), SEND_CONTROL_TIMEOUT_MS);
      signal.addEventListener('abort', abort, { once: true });
      this.controlWaiters.add(finish);
      // The dial can recover as an observer if this particular Send stops waiting for control.
      this.redial(() => this.controlWaiters.has(finish) && !signal.aborted && Date.now() < deadline);
    });
  }

  private handleMessage(raw: string): void {
    let json: unknown;
    try {
      json = JSON.parse(raw);
    } catch {
      return;
    }
    if (typeof json !== 'object' || json === null || Array.isArray(json)) return;
    const msg = json as Record<string, unknown>;

    // Any inbound frame is proof the socket is alive → reset the half-open watchdog.
    const nowIn = Date.now();
    if (this.lastInboundAt != null) {
      this.longestInboundGapMs = Math.max(this.longestInboundGapMs, nowIn - this.lastInboundAt);
    }
    this.lastInboundAt = nowIn;
    this.supervisor.inbound();
    this.keepalivesSinceProof = 0;
    this.counters['recv'] = (this.counters['recv'] ?? 0) + 1;

    // Keepalive echo (`{"t":"kb"}`) from the server — proof of life RN can't observe at the
    // protocol level. Not tied to a request; just updates liveness + diagnostics.
    if (msg.t === 'kb') {
      this.lastPongAt = Date.now();
      this.pongsSeen++;
      this.diag('pong');
      return;
    }

    // Server-pushed daemon presence (not tied to a request).
    if (msg.type === 'presence') {
      const parsed = ComputerPresenceSchema.safeParse(msg);
      this.verifiedPresenceEpoch = parsed.success ? this.supervisor.epoch : undefined;
      if (parsed.success) {
        const computerId = parsed.data.computer?.id;
        const protocol = parsed.data.runtime?.protocol;
        const pairing = this.opts.pairedLan;
        if (this.lanReads && pairing) {
          if (computerId && protocol) {
            this.restoredLanScope = undefined;
            this.lanReads.bind({ accountId: pairing.accountId, deviceId: pairing.deviceId, computerId, protocol });
          } else if (parsed.data.computer !== undefined || !this.restoredLanScope) {
            this.lanReads.retain(computerId);
          }
        } else this.codeReadRoutes.observePair(computerId, protocol);
        if (computerId && this.lastComputerId && this.lastComputerId !== computerId) {
          this.computerEpoch++;
          this.turnScopes.clear();
          this.seenSeq.clear();
          for (const id of this.codeReplays.keys()) {
            const callbacks = this.pending.get(id);
            this.finish(id);
            if (!this.codeRecoveryScopes.has(id))
              callbacks?.onInterrupted?.('The paired computer changed. Check the original conversation for saved output.');
          }
        }
        if (computerId) this.lastComputerId = computerId;
        this.computerPresence = parsed.data;
        if (parsed.data.automaticControl) {
          this.yielded = null;
          if (!this.activityAnnounced) {
            this.activityAnnounced = true;
            const socket = this.ws;
            this.activity(this.foreground ? 'foreground' : 'background');
            if (this.ws !== socket) return;
          }
        }
        this.opts.onComputer?.(parsed.data);
        this.opts.onYield?.(parsed.data.readOnly ? 'rejected' : null);
        for (const finish of this.controlWaiters) finish(parsed.data.readOnly
          ? new Error('Another device still has control. Your draft is kept. Try Send again.') : undefined);
      } else this.lanReads?.bind();
      const connected = msg.daemonConnected === true;
      const m = typeof msg.machine === 'string' ? msg.machine : null;
      const wasConnected = this.daemonConnected;
      this.daemonConnected = connected;
      if (!connected) for (const replay of this.codeReplays.values()) replay.pause();
      else if (!wasConnected) for (const [id, replay] of this.codeReplays)
        if (replay.hasGap || this.lost.has(id)) replay.recover();
      if (m) this.daemonMachine = m;
      this.diag('presence', `daemon=${connected}${m ? ` (${m})` : ''}`);
      this.opts.onPresence?.(connected, m);
      if (msg.daemonConnected === false) {
        for (const [id, cb] of this.pending) this.failModelRequest(id, cb);
      }
      return;
    }

    // Another device wants this user's one phone slot (#221). Park NOW rather than waiting for
    // the close that follows: the close often arrives as a bare 1005 with no reason, and acting
    // on the frame is what stops the two devices evicting each other about once a second.
    if (msg.type === 'device_conflict') {
      const outcome: DeviceYield = msg.outcome === 'evicted' ? 'evicted' : 'rejected';
      this.yielded = outcome;
      this.lanReads?.bind();
      for (const finish of this.controlWaiters) finish(new Error('Another device took control. Your draft is kept.'));
      this.diag('yield', outcome);
      this.setStatus('closed');
      this.opts.onYield?.(outcome);
      return;
    }

    // Daemon-pushed attention board (#320). Like presence, it isn't a reply to anything, so it
    // has to be handled here — above the seq dedup and the pending-request lookup below, both of
    // which key on `requestId` and would drop it on the floor.
    if (msg.type === 'attention_board') {
      const boards = readAttentionBoards(msg.boards);
      const writtenAt = typeof msg.writtenAt === 'string' ? msg.writtenAt : null;
      if (boards.length && writtenAt) {
        this.diag('attention', `${boards.length} board(s)`);
        this.opts.onAttentionBoard?.(boards, writtenAt);
      }
      return;
    }

    // Chat frames (M4): a message, a typing indicator, or a read receipt, pushed by the
    // SERVER on another user's action rather than by the daemon. Same reason they're
    // handled up here as presence and the attention board — no `requestId`, so the seq
    // dedup and pending-request lookup below would drop them.
    //
    // A dropped frame is never a lost message: the server committed it before pushing,
    // so the next fetch of the thread still has it. This is only the fast path.
    if (msg.type === 'message' || msg.type === 'typing' || msg.type === 'read' || msg.type === 'group_changed') {
      const conversationId = typeof msg.conversationId === 'string' ? msg.conversationId : null;
      if (conversationId) {
        this.diag('chat', `${msg.type} in ${conversationId.slice(0, 8)}`);
        this.opts.onChatEvent?.(msg as unknown as ChatEvent);
      }
      return;
    }

    // Workspace and repo pushes have no requestId. Handle them before per-turn lookup;
    // complete list refreshes repair missed pushes on reconnect and foreground.
    if (msg.kind === 'workspace-update') {
      const parsed = WorkspaceSnapshotSchema.safeParse(msg.snapshot);
      if (parsed.success && parsed.data.scope && typeof msg.computerId === 'string' &&
        msg.computerId === this.computerPresence?.computer?.id) {
        for (const listener of this.workspaceListeners) listener(parsed.data, msg.computerId);
      }
      return;
    }
    if (msg.kind === 'repos' && typeof msg.requestId !== 'string') {
      const repos = Array.isArray(msg.repos) ? (msg.repos as RepoRow[]) : [];
      this.opts.onReposPush?.(repos);
      return;
    }

    // Structured project output belongs to its durable request, never passive chat.
    if (['project-plan', 'day-plan'].includes(String(msg.purpose)) && typeof msg.requestId === 'string' && !this.pending.has(msg.requestId)) return;
    if (typeof msg.requestId === 'string') {
      if (this.foreignCodeTurn(msg.requestId)) return;
      const recovery = this.codeRecoveryScopes.get(msg.requestId);
      if (recovery && !this.currentCodeRecovery(recovery)) {
        this.finish(msg.requestId);
        return;
      }
    }

    const seq = typeof msg.seq === 'number' && Number.isSafeInteger(msg.seq) && msg.seq > 0 ? msg.seq : undefined;
    if (msg.seq !== undefined && seq === undefined) return;
    const ev = asStreamEvent(msg);
    if (seq !== undefined && typeof msg.requestId === 'string') {
      const replay = this.codeReplays.get(msg.requestId);
      if (replay) {
        replay.receive(seq, ev);
        return;
      }
      // Passive observation uses snapshots for canonical Code history. Other
      // streams retain their existing high-water deduplication.
      const lastSeq = this.seenSeq.get(msg.requestId) ?? 0;
      if (seq <= lastSeq) return;
      this.seenSeq.set(msg.requestId, seq);
      if (this.seenSeq.size > 1024) this.seenSeq.delete(this.seenSeq.keys().next().value!);
    }

    if (ev) {
      this.dispatchStream(ev, seq);
      return;
    }
    const resp = asResponse(msg);
    if (resp) {
      this.dispatchResponse(resp);
    }
  }

  private dispatchStream(ev: HarnessStreamEvent, seq?: number): void {
    const recovery = this.codeRecoveryScopes.get(ev.requestId);
    if (ev.type === 'accepted') {
      const accepted = HarnessStreamEventSchema.safeParse(ev);
      if (accepted.success && accepted.data.type === 'accepted' && accepted.data.scope) {
        const scope = accepted.data.scope;
        if (recovery && !matchesCodeRoute(recovery, scope)) {
          this.finish(ev.requestId);
          recovery.rejected = true;
          return;
        }
        if (scope.kind === 'code') this.rememberCodeComputer(ev.requestId);
        this.turnScopes.set(ev.requestId, scope);
        if (this.turnScopes.size > 1024) this.turnScopes.delete(this.turnScopes.keys().next().value!);
      }
    }
    const scope = this.turnScopes.get(ev.requestId);
    if (!this.pending.has(ev.requestId) && scope?.kind === 'code' && ['accepted', 'done', 'cancelled', 'error'].includes(ev.type)) {
      for (const listener of this.codeHistoryListeners) listener(scope);
    }
    const cb = this.pending.get(ev.requestId);
    if (!cb) {
      if (!this.getLedger().some((record) => record.requestId === ev.requestId))
        this.opts.onObservedEvent?.(ev, seq, scope);
      return;
    }
    if (ev.type !== 'error' && (!this.codeReplays.has(ev.requestId) || ev.type === 'accepted' || seq !== undefined))
      cb.onAccepted?.();
    if (ev.type === 'accepted' && ev.attachments) cb.onAttachments?.(ev.attachments, ev.requestId);
    cb.onTiming?.(ev);
    // Proof of life — this request wasn't actually dead. An `error` frame is NOT proof of life,
    // though: it's about to give up (unrecoverable pull) or defer (retryable). Recovering on it
    // logged a phantom `recovered` right before `gaveUp` (the same-millisecond artifact in the
    // #314 bundle) and, worse, on a retryable `pull deferred` it cleared the turn's grace timer
    // while the branch just returned — orphaning it with no timer to ever settle. So recover on a
    // real content/terminal frame, never on an error; the error branch owns lost-state from here.
    if (ev.type !== 'error') {
      this.recoverIfLost(ev.requestId);
      this.heardAt.set(ev.requestId, Date.now());
    }
    // Ledger: any streamed frame is inbound proof — advances the turn to `streaming` and
    // carries the phone's seq high-water (compared to the daemon log's `maxSeq` at merge).
    if (
      ev.type === 'delta' ||
      ev.type === 'tool_call' ||
      ev.type === 'artifact' || ev.type === 'attachment' || ev.type === 'decisions' ||
      ev.type === 'code_result' ||
      ev.type === 'clone_result'
    )
      this.recorder.frame(ev.requestId, seq);
    if (ev.type === 'compaction') {
      this.clearTimeout(ev.requestId);
      cb.onCompaction?.(ev.phase, seq);
    } else if (ev.type === 'retry') {
      // The provider is alive and waiting to try again, so this is not a silent turn.
      this.clearTimeout(ev.requestId);
      const retry = providerRetryFromFrame(ev);
      if (retry) cb.onRetry?.(retry, seq);
    } else if (ev.type === 'queue_state') {
      this.clearTimeout(ev.requestId);
      const separateTurn = SeparateTurnReasonSchema.safeParse(ev.separateTurn).data;
      cb.onQueueState?.(ev.state, seq, { ...(separateTurn ? { separateTurn } : {}), blockedBy: ev.blockedBy, message: ev.message, paused: ev.paused, waiting: ev.waiting === 'connection', ...(ev.backgroundWait ? { jobWait: ev.message } : {}) });
      // Not for a turn the watchdog asked about: its `running` is the answer to a question,
      // and a first-token clock on a turn that is quietly mid-build would mark it interrupted.
      const ask = this.probed.get(ev.requestId);
      if (ask) ask.runningAt ??= Date.now();
      else if (ev.state === 'running') this.armTimeout(ev.requestId, CODE_FIRST_TOKEN_TIMEOUT);
    } else if (ev.type === 'session') {
      cb.onSession?.(ev.sessionId, seq);
    } else if (ev.type === 'coding_progress') {
      this.clearTimeout(ev.requestId);
      cb.onCodingProgress?.(ev.progress, seq);
    } else if (ev.type === 'approval_request') {
      this.clearTimeout(ev.requestId);
      cb.onApproval?.(ev, seq);
    } else if (ev.type === 'approval_resolved') {
      cb.onApprovalResolved?.(ev.id, seq);
    } else if (ev.type === 'delta') {
      this.clearTimeout(ev.requestId); // first/any token → not unreachable
      this.buffers.set(ev.requestId, (this.buffers.get(ev.requestId) ?? '') + ev.text);
      cb.onDelta(ev.text, seq);
    } else if (ev.type === 'attachment') {
      this.clearTimeout(ev.requestId);
      cb.onAttachment?.(ev.attachment, seq);
    } else if (ev.type === 'decisions') {
      this.clearTimeout(ev.requestId);
      cb.onDecisions?.(ev.set, seq);
    } else if (ev.type === 'artifact') {
      this.clearTimeout(ev.requestId);
      cb.onArtifact?.(ev.artifact, seq);
    } else if (ev.type === 'tool_call') {
      this.clearTimeout(ev.requestId);
      cb.onToolCall?.(ev.name, ev.phase, seq);
    } else if (ev.type === 'code_result') {
      this.clearTimeout(ev.requestId);
      cb.onCodeResult?.(ev.diff, ev.branch, ev.mode, ev.movedFrom, seq, ev.checkpointWarning, ev.changes);
    } else if (ev.type === 'clone_result') {
      this.clearTimeout(ev.requestId);
      cb.onCloneResult?.(ev.repoId);
    } else if (ev.type === 'done') {
      const full = ev.text || this.buffers.get(ev.requestId) || '';
      const freshStart = ev.freshStart === true;
      if (freshStart) {
        this.diag(
          'session-reset',
          'daemon answered from a fresh, memoryless session',
          ev.requestId
        );
        this.recorder.sessionReset(ev.requestId);
      }
      this.recorder.session(ev.requestId, ev.sessionId);
      this.recorder.done(ev.requestId, seq);
      if (freshStart) this.maybeAutoIncident(ev.requestId, 'session reset'); // #314 step 5
      this.reportRescue(ev.requestId);
      this.finish(ev.requestId);
      cb.onDone(full, { sessionId: ev.sessionId, costUsd: ev.costUsd, freshStart, ...(seq === undefined ? {} : { seq }) });
    } else if (ev.type === 'cancelled') {
      this.recorder.cancelled(ev.requestId, seq);
      this.reportRescue(ev.requestId);
      this.finish(ev.requestId);
      cb.onCancelled?.(ev.queueAction, seq, ev.at);
    } else if (ev.type === 'error') {
      const retryable = (ev as unknown as { retryable?: boolean }).retryable === true;
      const isPull = this.pulling.has(ev.requestId);
      if (retryable) {
        // Daemon mid-reconnect / offline. An in-flight PULL just waits: don't re-run anything
        // and don't give up — keep the turn interrupted; the reconnect/presence trigger
        // re-issues the pull once the Mac is back.
        if (isPull) {
          this.pulling.delete(ev.requestId);
          this.diag('retry', 'pull deferred (daemon offline)', ev.requestId);
          this.recorder.pullDeferred(ev.requestId, 'daemon offline');
          return;
        }
        // An undeliverable or uncertain request is never replayed as fresh work.
        // Only pull retrieves already-produced output. The user can explicitly send again.
      }
      // Unsequenced pull failures describe missing evidence. A sequenced error is
      // the stored execution outcome and must retain its message and error code.
      if (isPull && seq === undefined && !ev.code) {
        this.diag('lost', 'pull unrecoverable', ev.requestId);
        this.recorder.gaveUp(ev.requestId, 'pull unrecoverable');
        this.maybeAutoIncident(ev.requestId, 'turn cut off'); // #314 step 5
        this.finishReplyRecovery(ev.requestId, cb);
        return;
      }
      this.diag('error', ev.message, ev.requestId);
      this.recorder.error(ev.requestId, ev.message, seq);
      this.reportRescue(ev.requestId);
      this.finish(ev.requestId);
      cb.onError(ev.message, seq, ev.code, providerFailureFromFrame(ev));
    }
  }

  private dispatchResponse(resp: HarnessResponse): void {
    if (resp.kind === 'control' && resp.accepted && resp.historyScope) {
      const parsed = ControlResponseSchema.safeParse(resp);
      if (parsed.success && parsed.data.historyScope)
        for (const listener of this.codeHistoryListeners) listener(parsed.data.historyScope);
    }
    const cb = this.pending.get(resp.requestId);
    if (!cb) return;
    this.recoverIfLost(resp.requestId);
    if (resp.kind === 'ask' || resp.kind === 'briefing') {
      this.recorder.session(resp.requestId, 'sessionId' in resp ? resp.sessionId : undefined);
      this.recorder.done(resp.requestId);
    }
    this.finish(resp.requestId);
    if (resp.kind === 'ask' || resp.kind === 'briefing') {
      const sessionId = 'sessionId' in resp ? resp.sessionId : undefined;
      cb.onDone(resp.text, { sessionId, costUsd: resp.costUsd });
    } else if (resp.kind === 'control') {
      cb.onControl?.(resp);
    } else if (resp.kind === 'commands') {
      cb.onCommands?.(resp.commands);
    } else if (resp.kind === 'usage') {
      cb.onUsage?.(resp.usage);
    } else if (resp.kind === 'models') {
      cb.onModels?.(resp.models);
    } else if (resp.kind === 'attachment-read') {
      const result = AttachmentReadResultSchema.safeParse(resp.result);
      if (result.success) cb.onAttachmentRead?.(result.data);
      else cb.onError('The computer returned an invalid attachment. Try again.');
    } else if (resp.kind === 'file-upload') {
      const result = FileUploadReceiptSchema.safeParse(resp.receipt);
      if (result.success) cb.onFileUpload?.(result.data);
      else cb.onError('The computer returned an invalid file receipt. Retry the upload.');
    } else if (resp.kind === 'video-upload') {
      const result = VideoUploadReceiptSchema.safeParse(resp.receipt);
      if (result.success) cb.onVideoUpload?.(result.data);
      else cb.onError('The computer returned an invalid video receipt. Retry the upload.');
    } else if (resp.kind === 'transcription') {
      const result = SpeechTranscriptSchema.safeParse(resp.transcript);
      if (result.success) cb.onTranscription?.(result.data);
      else cb.onError('The computer returned an invalid transcript. Keep the recording and retry.');
    } else if (resp.kind === 'repos') {
      cb.onRepos?.(resp.repos);
    } else if (resp.kind === 'prs') {
      cb.onPrs?.({ branch: resp.branch, prs: resp.prs, error: resp.error });
    } else if (resp.kind === 'workspaces') {
      cb.onWorkspaces?.(resp.snapshot);
    } else if (resp.kind === 'workspace-io') {
      cb.onWorkspaceIO?.(resp.result);
    } else if (resp.kind === 'recall') {
      const result = RecallResponseSchema.safeParse(resp.result);
      if (result.success) cb.onRecall?.(result.data);
      else cb.onError('The computer returned an invalid recall response. Update Lucidity and retry.');
    } else if (resp.kind === 'automations') {
      cb.onAutomations?.(resp.snapshot);
    } else if (resp.kind === 'provider-accounts') {
      const result = ProviderAccountsViewSchema.safeParse(resp.accounts);
      if (result.success) cb.onProviderAccounts?.(result.data);
      else cb.onError('Update Lucidity to read AI account settings.');
    } else if (resp.kind === 'config') {
      const r = resp as ConfigResponse;
      cb.onConfig?.(r.config, {
        needsRestart: r.needsRestart,
        restarting: r.restarting,
        error: r.error,
      });
    } else if (resp.kind === 'attention') {
      const board = resp.board;
      cb.onAttention?.(
        board && typeof board.writtenAt === 'string' && Array.isArray(board.boards)
          ? { boards: readAttentionBoards(board.boards), writtenAt: board.writtenAt }
          : null
      );
    } else if (resp.kind === 'incident') {
      const r = resp as unknown as { written?: boolean; path?: string; summary?: string };
      cb.onIncident?.({ written: r.written === true, path: r.path, summary: r.summary });
    } else if (resp.kind === 'voice-diag') {
      const r = resp as unknown as { written?: boolean; path?: string };
      cb.onVoiceDiag?.({ written: r.written === true, path: r.path });
    }
  }

  private armTimeout(id: string, override?: number): void {
    const ms = override ?? this.opts.firstTokenTimeoutMs ?? DEFAULT_FIRST_TOKEN_TIMEOUT;
    const timer = setTimeout(() => {
      const cb = this.pending.get(id);
      if (!cb) return;
      this.clearTimeout(id);
      this.diag('timeout', undefined, id);
      if (this.failModelRequest(id, cb)) return;
      this.recorder.timeout(id);
      this.markLost(
        id,
        cb,
        'The reply was interrupted. Saved output will be checked when the computer is available; this request will not run again automatically.'
      );
    }, ms);
    this.timers.set(id, timer);
  }

  private clearTimeout(id: string): void {
    const t = this.timers.get(id);
    if (t) {
      clearTimeout(t);
      this.timers.delete(id);
    }
  }

  /** Drop everything held for a request that is about to be sent again. */
  forget(requestId: string): void {
    this.finish(requestId);
  }

  private finish(id: string): void {
    this.clearTimeout(id);
    this.pending.delete(id);
    this.buffers.delete(id);
    this.seenSeq.delete(id);
    this.codeReplays.get(id)?.stop();
    this.codeReplays.delete(id);
    this.sent.delete(id);
    this.retried.delete(id);
    this.lost.delete(id);
    this.pulling.delete(id);
    this.heardAt.delete(id);
    this.probed.delete(id);
    const lt = this.lostTimers.get(id);
    if (lt) {
      clearTimeout(lt);
      this.lostTimers.delete(id);
    }
  }

  /**
   * The client gave up on `id` (first-token timeout, or the socket dropped) without
   * daemon confirmation either way. Surfaces it as a recoverable interruption now
   * (honest UX — don't hide the stall) but keeps `id` in `pending`/`buffers` for
   * `LOST_GRACE_MS`: the room
   * forwards by last-writer-wins, so if the daemon is still working and the phone
   * reconnects before it replies, the real event still lands and `recoverIfLost`
   * un-does this — turning a false "didn't respond" into the actual answer.
   */
  private markLost(
    id: string,
    cb: AskCallbacks,
    message: string,
    graceMs: number = this.opts.lostGraceMs ?? LOST_GRACE_MS
  ): void {
    const recovery = this.codeRecoveryScopes.get(id);
    if (recovery && !this.currentCodeRecovery(recovery)) { this.finish(id); return; }
    if (this.lost.has(id)) return; // already in limbo (e.g. a second disconnect)
    this.lost.add(id);
    this.diag('lost', undefined, id);
    this.recorder.lost(id);
    // A disconnect/timeout is NOT a real error — surface it as a recoverable interruption
    // (the UI shows a "reconnecting" spinner and keeps the partial reply). Callers that
    // don't distinguish (repos, clone) fall back to onError, preserving prior behavior.
    (cb.onInterrupted ?? cb.onError)(message);
    const timer = setTimeout(() => {
      if (!this.lost.has(id)) return; // recovered meanwhile
      if (recovery && !this.currentCodeRecovery(recovery)) { this.finish(id); return; }
      this.recorder.gaveUp(id, 'grace elapsed'); // no recovery in the window → cut off
      this.maybeAutoIncident(id, 'turn cut off'); // #314 step 5 — file before we forget it
      this.finishReplyRecovery(id, cb);
    }, graceMs);
    this.lostTimers.set(id, timer);
  }

  /**
   * Re-fetch an interrupted turn from the daemon's durable turn log (#…), resuming from
   * `sinceSeq`. Mints a fresh `pull` request; the daemon replays every logged frame after
   * `sinceSeq` UNDER the original `targetId`, so the frames route back to this turn's callbacks
   * and dedup by `seq`. A pull re-fetches already-produced output — it never re-runs the turn —
   * so it is safe even for a coding turn (no duplicate edits). This is what makes recovery
   * automatic: after a phone reconnect, a relaunch, an API restart, or a daemon-side drop, the
   * phone pulls the tail instead of settling the turn as "cut off".
   *
   * For a turn still tracked in THIS session (a same-session reconnect) the existing
   * subscription/buffer are kept; one orphaned across a relaunch is registered fresh from `cb`.
   * Seeds the seq high-water so a daemon that ignores `sinceSeq` (replays from 1) has its
   * already-seen frames deduped away — and it never LOWERS an in-memory high-water, so a
   * same-session pull from a stale persisted `sinceSeq` can't double a delta the live socket
   * already showed. Never arms a first-token timeout (a pull has no model run to wait on).
   */
  hasSubscription(requestId: string): boolean { return this.pending.has(requestId); }

  private rememberCodeComputer(id: string): void {
    if (!this.lastComputerId || this.codeComputers.has(id)) return;
    this.codeComputers.set(id, this.lastComputerId);
    if (this.codeComputers.size > 1024) this.codeComputers.delete(this.codeComputers.keys().next().value!);
  }

  private foreignCodeTurn(id: string): boolean {
    const computer = this.codeComputers.get(id);
    return computer !== undefined && computer !== this.lastComputerId;
  }

  private currentCodeRecovery(scope: CodeRecoveryScope | BoundCodeRecovery): boolean {
    return !this.closedByUser && scope.computerId === this.computerPresence?.computer?.id &&
      (!('computerEpoch' in scope) || (!scope.rejected && scope.computerEpoch === this.computerEpoch)) &&
      !!scope.repoId && (scope.mode !== 'in-place' || !scope.workerId) && scope.current();
  }

  private finishReplyRecovery(id: string, cb?: AskCallbacks): void {
    const recovery = this.codeRecoveryScopes.get(id);
    const scope: TurnScope | undefined = recovery
      ? { kind: 'code', repoId: recovery.repoId, workerId: recovery.workerId, mode: recovery.mode }
      : this.turnScopes.get(id);
    this.finish(id);
    cb?.onGaveUp?.();
    if (scope?.kind === 'code') for (const listener of this.codeHistoryListeners) listener(scope);
  }

  private watchCode(id: string, sinceSeq: number): TurnReplay<HarnessStreamEvent | null> {
    this.rememberCodeComputer(id);
    const current = () => {
      const recovery = this.codeRecoveryScopes.get(id);
      if (!recovery || this.currentCodeRecovery(recovery)) return true;
      this.finish(id);
      return false;
    };
    const replay = new TurnReplay<HarnessStreamEvent | null>(sinceSeq, {
      deliver: frame => {
        if (!current()) return;
        const seq = replay.seq;
        if (!replay.hasGap) this.pulling.delete(id);
        if (frame) this.dispatchStream(frame, seq);
      },
      pull: cursor => {
        if (!current()) return false;
        if (!this.daemonConnected || this.status !== 'open' || !this.ws || this.isSocketLikelyDead()) return false;
        const at = Date.now();
        try {
          this.ws.send(JSON.stringify({ id: uuidv7(), stream: true, kind: 'pull', targetId: id, sinceSeq: cursor }));
        } catch { return false; }
        this.pulling.set(id, at);
        this.heardAt.set(id, at);
        this.recorder.pull(id, cursor);
        return true;
      },
      historyRequired: () => {
        if (!current()) return;
        // The replay and its grace timer are gone. Retain the partial reply
        // until workspace history supplies authoritative output.
        this.finishReplyRecovery(id, this.pending.get(id));
      },
    });
    this.codeReplays.set(id, replay);
    return replay;
  }

  pull(targetId: string, sinceSeq: number, cb: AskCallbacks, code?: CodeRecoveryScope): void {
    if (code && !this.currentCodeRecovery(code)) return;
    if (this.foreignCodeTurn(targetId)) {
      cb.onInterrupted?.('This reply belongs to another computer. Check the original conversation.');
      return;
    }
    let recovery = this.codeRecoveryScopes.get(targetId);
    if (targetId && (code || this.codeReplays.has(targetId))) {
      if (code) {
        const knownRoute = this.turnScopes.get(targetId);
        if (knownRoute && !matchesCodeRoute(code, knownRoute)) return;
        if (recovery && (recovery.rejected || recovery.computerId !== code.computerId ||
          !matchesCodeRoute(code, { kind: 'code', ...recovery }))) return;
        // Old bindings still reject unsolicited frames. A validated explicit pull on
        // the original computer may replace the binding after a pairing round trip.
        if (!recovery || recovery.computerEpoch !== this.computerEpoch) {
          recovery = { ...code, computerEpoch: this.computerEpoch };
          this.codeRecoveryScopes.set(targetId, recovery);
          if (this.codeRecoveryScopes.size > 1024) this.codeRecoveryScopes.delete(this.codeRecoveryScopes.keys().next().value!);
        }
      }
      if (recovery && !this.currentCodeRecovery(recovery)) return;
      if (!this.pending.has(targetId)) {
        this.pending.set(targetId, cb);
        this.buffers.set(targetId, '');
      }
      const replay = this.codeReplays.get(targetId) ?? this.watchCode(targetId, sinceSeq);
      replay.advance(sinceSeq);
      const active = this.pending.get(targetId);
      if (active) this.markLost(targetId, active, 'Checking saved output when the computer is available…');
      replay.recover();
      return;
    }
    if (recovery && !this.currentCodeRecovery(recovery)) return;
    // One pull per turn at a time, but an unanswered one only holds the slot for a while.
    const pulledAt = this.pulling.get(targetId);
    if (!targetId || (pulledAt !== undefined && Date.now() - pulledAt < PULL_RETRY_MS)) return;
    this.pulling.set(targetId, Date.now());
    this.heardAt.set(targetId, Date.now());
    const fresh = !this.pending.has(targetId);
    if (fresh) {
      // A relaunch orphan — no live subscription. A relay replay-on-join may have advanced
      // seenSeq with no cb to receive those frames, so RESET it to sinceSeq or the pull's
      // frames (sinceSeq+1…) would be deduped away.
      this.pending.set(targetId, cb);
      this.buffers.set(targetId, '');
      this.seenSeq.set(targetId, sinceSeq);
    } else {
      // A same-session turn — its live subscription kept the true high-water. Only RAISE it
      // toward sinceSeq, never lower it, so a pull from a stale persisted sinceSeq can't
      // re-show a delta the live socket already displayed.
      const cur = this.seenSeq.get(targetId) ?? 0;
      if (sinceSeq > cur) this.seenSeq.set(targetId, sinceSeq);
    }
    const active = this.pending.get(targetId) ?? cb;
    // Mark it recoverable (spinner, not a red error). A no-op if it's already 'lost' (a
    // same-session drop already did this), so the existing grace timer stands.
    this.markLost(targetId, active, 'Checking saved output when the computer is available…');
    const payload = JSON.stringify({
      id: uuidv7(),
      stream: true,
      kind: 'pull',
      targetId,
      sinceSeq,
    });
    this.diag('send', 'pull', targetId);
    this.recorder.pull(targetId, sinceSeq);
    if (this.ws && this.status === 'open' && !this.isSocketLikelyDead()) {
      this.ws.send(payload);
    } else {
      this.outbox.push(payload);
      if (this.closedByUser || this.yielded || this.refused) return;
      if (this.status === 'open' || this.status === 'closed') this.reconnect();
      else void this.connect();
    }
  }

  /**
   * Ask the computer again about every subscribed turn that has gone quiet. Runs on the
   * keepalive tick, so only while the socket is open, and only when the computer is in the
   * room to answer. Unlike {@link pull} it does not mark the turn interrupted: a healthy turn
   * that is just thinking gets a `queue_state` back and nothing on screen changes.
   */
  probeQuietTurns(now: number = Date.now()): void {
    if (!this.daemonConnected || this.isSocketLikelyDead()) return;
    for (const id of this.pending.keys()) {
      if (!this.recorder.get(id)) continue; // only real prompt turns have a log to pull
      const quietFor = now - (this.heardAt.get(id) ?? now);
      if (quietFor < (this.lost.has(id) ? LOST_PROBE_MS : SILENT_PROBE_MS)) continue;
      const pulledAt = this.pulling.get(id);
      if (pulledAt !== undefined && now - pulledAt < PULL_RETRY_MS) continue;
      const replay = this.codeReplays.get(id);
      if (replay) {
        this.probed.set(id, { at: now });
        replay.recover();
        continue;
      }
      const sinceSeq = this.seenSeq.get(id) ?? 0;
      this.pulling.set(id, now);
      this.heardAt.set(id, now); // one ask per quiet window, not one per keepalive
      this.probed.set(id, { at: now });
      this.diag(
        'probe',
        `quiet ${Math.round(quietFor / 1000)}s, since=${sinceSeq}${this.lost.has(id) ? ', interrupted' : ''}`,
        id
      );
      this.recorder.pull(id, sinceSeq);
      this.ws?.send(JSON.stringify({ id: uuidv7(), stream: true, kind: 'pull', targetId: id, sinceSeq }));
    }
  }

  /** The ending arrived as the answer to the watchdog's ask: the computer had finished the turn
   *  and the phone was not told, which is the failure #505 is about, so file it. */
  private reportRescue(id: string): void {
    const ask = this.probed.get(id);
    const now = Date.now();
    if (!ask || now - ask.at > PROBE_ANSWER_MS) return;
    if (ask.runningAt !== undefined && now - ask.runningAt > REPLAY_BURST_MS) return;
    this.diag('recover', 'settled after the watchdog asked again', id);
    this.maybeAutoIncident(id, 'finished turn recovered by watchdog');
  }

  /** A real event arrived for `id` — it wasn't actually dead. Clears the grace timer;
   *  callers still run their normal handling afterward. */
  private recoverIfLost(id: string): void {
    if (!this.lost.delete(id)) return;
    this.diag('recover', undefined, id);
    this.recorder.recovered(id);
    const t = this.lostTimers.get(id);
    if (t) {
      clearTimeout(t);
      this.lostTimers.delete(id);
    }
  }

  private failAll(message: string): void {
    for (const [id, cb] of this.pending) {
      if (this.failModelRequest(id, cb)) continue;
      if (this.lost.has(id)) continue; // already given up on from an earlier failure
      this.clearTimeout(id);
      this.markLost(id, cb, message);
    }
  }

  private failModelRequest(id: string, cb: AskCallbacks): boolean {
    if (!cb.modelRequestFailure) return false;
    this.finish(id);
    cb.onError(cb.modelRequestFailure);
    return true;
  }

  private clearAllTimers(): void {
    for (const [, t] of this.timers) clearTimeout(t);
    this.timers.clear();
    for (const [, t] of this.lostTimers) clearTimeout(t);
    this.lostTimers.clear();
  }

  private setStatus(status: RoomStatus): void {
    this.status = status;
    this.opts.onStatus?.(status);
  }
}

/** Build the room WebSocket URL from the REST API base (http→ws, https→wss). `deviceId` is a
 *  stable per-install id: it's how the relay tells this phone reconnecting (replace itself,
 *  silently) from a second device wanting in (turned away, so the two can't evict each other
 *  in a loop — #221). Omit it and the relay falls back to plain last-writer-wins. */
export function roomWsUrl(apiUrl: string, deviceId?: string, releaseId?: string | null, profile?: import('@lucidity/shared').ControlDeviceProfile): string {
  const base = apiUrl.replace(/\/+$/, '').replace(/^http/, 'ws');
  return `${base}/api/room?role=phone&observe=1&control=automatic&features=expanded${deviceId ? `&device=${encodeURIComponent(deviceId)}` : ''}${releaseId ? `&release=${encodeURIComponent(releaseId)}` : ''}${profile ? `&deviceName=${encodeURIComponent(profile.name)}&deviceKind=${profile.kind}` : ''}`;
}

// The live room client, published by LucidProvider so screens mounted OUTSIDE the
// provider (Settings, and the Daemon Settings screen it pushes) can reach the socket
// without opening a second one — the relay pairs one phone per user, so a duplicate
// socket would knock the tabs' connection offline. The provider stays mounted beneath a
// pushed screen, so this reference is live whenever a settings screen is on top.
let sharedRoomClient: LucidRoomClient | null = null;
export function setSharedRoomClient(client: LucidRoomClient | null): void {
  sharedRoomClient = client;
}
export function getSharedRoomClient(): LucidRoomClient | null {
  return sharedRoomClient;
}
