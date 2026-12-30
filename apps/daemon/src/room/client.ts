import type { BackgroundRelease } from '@lucidity/runtime';
import { COMPUTER_PROTOCOL, isHostedApiUrl, isOrdinaryCodeTraceRequest, RELAY_CODE_CONTROLLER_TYPE } from '@lucidity/shared';
import { RelayCodeController } from './relayCodeController.js';
import type { VerifiedCodeAdmission } from './verifiedCodeAdmission.js';
import { daemonCodeTrace } from '../codeTurnTrace.js';
import { AttachmentPeers } from '../attachments/peers.js';
import { DEVICE_INSTALLATION_PROOF_HEADER, withSpokenReplyNudge } from '@lucidity/shared';
import type { AccountUsageQuery, AccountUsageResult, ProviderAccountCommand, ProviderAccountsView } from '@lucidity/shared';
import { diskFailure } from '../diskSpace.js';
import type { AttachmentStore } from '../attachments/store.js';
import type { AttachmentSessions } from '../attachments/sessions.js';
import type { CodingProgressChecks } from '../coding/progress.js';
import { abortTurnForShutdown, finishTurn, recordObservedStop, requestTurnStop, type StopAttribution } from '../coding/turnCancellation.js';
import type { ChatAttachment, FileUploadMetadata, HarnessFile, WorkspaceIOCommand } from '@lucidity/shared';
import { WORKTREE_UNAVAILABLE_CODE } from '@lucidity/shared';
import { recallCommand, type RecallBackend } from '../recall/command.js';
import type { VideoStore } from '../video/store.js';
import { publishDurably } from './durablePublish.js';
import { CodingActivityTracker } from './codingActivity.js';
import { computerId, computerRuntime } from './computer.js';
import { DurableTurnQueue, QueuedSteeringUnavailable } from './turnQueue.js';
import type { TurnHold } from './offlineHold.js';
import { providerReachable } from './providerReachable.js';
import type { CodeOrigin } from '../coding/codeOrigin.js';
import { WorkPausedError, type WorkAdmission } from '../updates/admission.js';
import { STEER_UNAVAILABLE, type AgentControls } from '../agentControls.js';
import type { AgentProvider, ExecutorModel } from '@lucidity/runtime';
import { WebSocket } from 'ws';
import {
  HarnessRequestSchema,
  DaemonUpdateReadySchema,
  DAEMON_UPDATE_PROTOCOL,
  type HarnessRequest,
  type AgentCommandOption,
  type AgentCommandContext,
  computerAvailability,
  type ComputerRuntime,
  type ProviderHealth,
} from '@lucidity/shared';
import { decodeSession, providerErrorFields } from '@lucidity/runtime';
import type {
  WorkspaceMode,
  PrInfo,
  HarnessImage,
  DaemonConfigView,
  DaemonConfigPatch,
} from '@lucidity/shared';
import type { ExecutorStreamEvent, LucidHarness } from '@lucidity/runtime';
import type { DaemonConfig } from '../config.js';
import type { AutomationService } from '../automations/service.js';
import type { Vault } from '../vault.js';
import {
  loadAskContext,
  loadBriefingContext,
  type AskContext,
  type BriefingContext,
} from './context.js';
import { resolveRepo } from '../coding/repos.js';
import { listAllowlist } from '../coding/discover.js';
import { currentBranch, repoWebUrl } from '../coding/worktree.js';
import { listPrs as resolvePrs } from '../coding/listPrs.js';
import {
  combineSignals,
  consumeResumed,
  isAbortError,
  RESUME_FIRST_OUTPUT_MS,
} from '../streamDeadline.js';
import { TurnLogStore } from '../turnLog.js';
import type { AttentionPublisher } from '../attention.js';
import type { AttentionBoardEntry, ProviderHandoff } from '@lucidity/shared';
import { LaneQueue } from '../queue.js';
import { RoomTelemetry } from './telemetry.js';
import { buildIncidentBundle, writeIncidentBundle } from './incidents.js';
import { writeVoiceDiagBundle } from './voiceDiag.js';
import type { SpeechService } from '../speech/service.js';
import { VoiceCaptureService } from '../speech/captures.js';
import { CONFIG_DIR } from '../config.js';
import { handoffPrompt } from '../handoff.js';
import { createHash, randomUUID } from 'node:crypto';
import { join } from 'node:path';
import { uuidv7 } from 'uuidv7';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';

/** Frame `type`s that carry recoverable turn output — the ones written to the durable
 *  turn log and stamped with a `seq`. Buffered responses (`kind` replies) and any other
 *  control frame are forwarded verbatim, unlogged and unstamped. */
/** How long a composed board is reused before a plain `attention` fetch pays for a new one.
 *  The Dashboard fetches on every open, so without this a few app switches would each cost a
 *  model turn to re-say the same thing. Pull-to-refresh bypasses it. */
const BOARD_CACHE_MS = 15 * 60 * 1000;

const STREAM_EVENT_TYPES = new Set([
  'session',
  'approval_request',
  'approval_resolved',
  'coding_progress',
  'delta',
  'tool_call',
  'artifact',
  'attachment',
  'decisions',
  'compaction',
  'retry',
  'done',
  'code_result',
  'clone_result',
  'error',
  'cancelled',
]);

/**
 * The daemon's outbound client to the hosted room (#255). It dials
 * `wss://<api>/api/room?role=daemon` with the `luc_` key, then serves the harness
 * over the socket: each inbound {@link HarnessRequestSchema} request runs through
 * {@link LucidHarness} and its reply (buffered or streamed) goes back correlated
 * by request id. This is the FREE path — the model runs locally via `claude -p`.
 *
 * It must never take the daemon down: reconnects with capped backoff and treats
 * every failure as recoverable. Auth rides an `Authorization` header (the reason
 * we use the `ws` package — Node's global WebSocket can't set request headers).
 */

export type CodeHandler = (
  req: {
    senderKind?: 'human' | 'agent';
    agentMessage?: import('@lucidity/shared').AgentMessage;
    agentContinuationOf?: string;
    teamRequest?: import('@lucidity/shared').RepositoryRequest;
    scheduledTaskId?: string;
    replyTo?: import('@lucidity/shared').ConversationSource;
    recoveryOf?: string;
    id: string;
    repoId: string;
    prompt: string;
    queuedFollowUps?: number;
    batch?: { on: boolean; mode: 'auto' | 'on' | 'off' };
    images?: HarnessImage[];
    files?: HarnessFile[];
    videos?: string[];
    resume?: string;
    provider?: AgentProvider;
    fastMode?: import('@lucidity/shared').CodeRequest['fastMode'];
    handoff?: ProviderHandoff;
    workerId?: string;
    mode?: WorkspaceMode;
    expectedBranch?: string;
  },
  ctx: { send: (obj: unknown) => void; signal?: AbortSignal; hold?: TurnHold;
    /** Told when the turn only waits on background jobs, with the way to end it early. */
    backgroundWait?: (release?: BackgroundRelease) => void },
) => Promise<void>;

/** Desktop clone into the person's repository folders: preview, or clone and reply once. */
export type CloneRepositoryHandler = (
  input: { source: string; root?: string; plan?: boolean },
  signal?: AbortSignal,
) => Promise<{ plan: import('@lucidity/shared').ClonePlan; cloned?: boolean }>;

export type CloneHandler = (
  req: { id: string; url: string },
  ctx: { send: (obj: unknown) => void; signal?: AbortSignal },
) => Promise<void>;

/** One row of the phone's repo picker: which repo, what branch it sits on right now,
 *  and whether this daemon will let a turn run in that checkout (#121). */
export interface RepoInfo {
  id: string;
  branch?: string;
  allowInPlace: boolean;
  /** The repo's GitHub web base (`https://github.com/owner/repo`), when `origin` is a github.com
   *  remote — lets the phone jump to its PRs/Issues/Project pages. Absent for non-GitHub repos. */
  htmlUrl?: string;
}

export interface DispatchDeps {
  attachmentPeers?: Pick<AttachmentPeers, 'answer' | 'send'>;
  workspaceIO?: (command: WorkspaceIOCommand) => Promise<unknown>;
  recallService?: RecallBackend;
  admission?: WorkAdmission;
  videos?: VideoStore;
  attachments?: AttachmentStore;
  attachmentSessions?: AttachmentSessions;
  /** Ask can use documents and clips only when the chat agent gives it file tools. */
  askAttachments?: { enabled: boolean; context?: (ids: string[]) => Promise<string>; videoContext?: (ids: string[], signal?: AbortSignal) => Promise<string> };
  workspaces?: WorkspaceRegistry;
  speech?: Pick<SpeechService, 'transcribe'>;
  captures?: Pick<VoiceCaptureService, 'submit' | 'status'>;
  /** Set for queued turns: keeps a message that could not reach its provider. */
  hold?: TurnHold;
  backgroundWait?: (release?: BackgroundRelease) => void;
  turnQueue?: DurableTurnQueue;
  recordAcceptance?: boolean;
  runtime?: () => ComputerRuntime;
  progressChecks?: CodingProgressChecks;
  controls?: AgentControls;
  steerLinkedReply?: AgentControls['steer'];
  providerAccounts?: (command: ProviderAccountCommand) => Promise<ProviderAccountsView>;
  models?: (provider: AgentProvider, context?: AgentCommandContext, sessionId?: string) => Promise<ExecutorModel[]>;
  accountUsage?: (query: AccountUsageQuery) => Promise<AccountUsageResult>;
  usage?: (provider: AgentProvider) => Promise<import('@lucidity/shared').AiUsage>;
  commands?: (provider: AgentProvider, context?: AgentCommandContext) => Promise<AgentCommandOption[]>;
  mcpStatus?: (provider: AgentProvider, context?: AgentCommandContext) => Promise<import('@lucidity/shared').AgentMcpServer[]>;
  harness: LucidHarness;
  askContext: (query?: string) => Promise<AskContext>;
  briefingContext: () => Promise<BriefingContext>;
  /** Serialize + send one wire message to the counterpart (phone). For a stream frame
   *  this appends it to the durable turn log and stamps a `seq` before sending; other
   *  frames pass through verbatim. */
  send: (obj: unknown) => void;
  /** Send a frame WITHOUT logging or stamping it — used to replay already-logged frames
   *  for a `pull` (re-logging would duplicate them). */
  sendRaw: (obj: unknown) => void;
  /** The durable per-turn logs, for serving a `pull` (read the log, replay the gap). */
  turnLogs: TurnLogStore;
  /** Aborts in-flight model runs on daemon shutdown. */
  signal?: AbortSignal;
  /** Handle a `code` turn (M7). Absent → coding stays disabled. */
  codeHandler?: CodeHandler;
  /** Handle a `clone` turn (#78). Absent → phone cloning stays disabled. */
  cloneHandler?: CloneHandler;
  cloneRepository?: CloneRepositoryHandler;
  /** The phone's repo picker (`repos` request). A callback, not a value: resolving each
   *  repo's live branch shells out to git, and only this one request kind needs it. */
  listRepos?: () => Promise<RepoInfo[]>;
  /** The Code tab's PR chip + repo-wide list (`prs` request). Shells out to `gh`, so like
   *  `listRepos` it's a per-request callback. Absent → the phone gets an empty list. */
  listPrs?: (
    repoId: string,
    mode?: WorkspaceMode,
  ) => Promise<{ branch?: string; prs: PrInfo[]; error?: string }>;
  /** In-flight requests keyed by request id, so a `cancel` message can abort one (stop button). */
  inFlight?: Map<string, AbortController>;
  /** The Dashboard's attention board (#320): serves a phone `attention` pull from the cache, and
   *  caches + pushes whatever it composes. Absent → the phone gets a null board. */
  attention?: AttentionPublisher;
  /** Diagnostics/warning sink. Defaults to stderr. */
  logger?: (msg: string) => void;
  /** Read the daemon's redacted config (`getConfig`, Daemon Settings). Absent → editing disabled. */
  getConfig?: () => DaemonConfigView;
  connectionHealth?: (request: NonNullable<Extract<HarnessRequest, { kind: 'getConfig' }>['connectionHealth']>) => import('@lucidity/shared').ConnectionHealth | undefined;
  automations?: AutomationService;
  /** Persist + live-apply a config patch (`setConfig`). Returns the new redacted config plus
   *  whether the change needs a restart and whether one was triggered. Absent → editing disabled. */
  setConfig?: (
    patch: DaemonConfigPatch,
    restart: boolean,
  ) => { config: DaemonConfigView; needsRestart: boolean; restarting: boolean };
  /** Relaunch the daemon so boot-wired changes take effect. Called AFTER the ack is sent. */
  requestRestart?: () => void;
  /** First-output deadline (ms) for a resumed run before it's treated as a dead handle. Test seam. */
  resumeDeadlineMs?: number;
  /** Serialises execution in each workspace. Durable queued requests resolve their
   * predecessor's session on the daemon before taking this lane. */
  queue?: LaneQueue;
  /** Structured connection telemetry (#314) — the daemon's side of the join. Records the
   *  request timeline and supplies it as the incident bundle's connection context. */
  telemetry?: RoomTelemetry;
  /** The daemon's friendly machine name, stamped on incident bundles. */
  machine?: string;
  /** Where to write incident bundles. Absent → the standard `~/.lucidity/incidents`. */
  incidentsDir?: string;
}

function sendStreamEvent(
  send: (obj: unknown) => void,
  requestId: string,
  ev: ExecutorStreamEvent,
  freshStart = false,
): void {
  if (ev.type === 'session')
    send({ type: 'session', requestId, sessionId: ev.sessionId });
  else if (ev.type === 'delta')
    send({ type: 'delta', requestId, text: ev.text });
  else if (ev.type === 'tool_call' || ev.type === 'attachment' || ev.type === 'decisions' || ev.type === 'compaction' || ev.type === 'retry')
    send({ ...ev, requestId });
  else
    send({
      type: 'done',
      requestId,
      text: ev.text,
      sessionId: ev.sessionId,
      costUsd: ev.costUsd,
      ...(freshStart ? { freshStart: true } : {}),
    });
}

/**
 * Resolve a new request's uploads before acceptance: vision bytes for prepared images, metadata
 * for documents, and the references every device will show. Videos are adopted into the
 * attachment store so they outlive the video cache. An already accepted request resolves nothing,
 * so a replayed acceptance never rereads an upload that may have expired since.
 */
async function resolveAttachments(req: HarnessRequest, deps: Pick<DispatchDeps, 'turnLogs' | 'attachments' | 'videos' | 'askAttachments'>): Promise<
  { images?: HarnessImage[]; files?: FileUploadMetadata[]; attachments: ChatAttachment[]; ids: string[]; bound: string[] } | undefined> {
  if ((req.kind !== 'code' && req.kind !== 'ask') || deps.turnLogs.runtime.command(req.id)) return undefined;
  const imageIds = req.uploadedImages ?? [];
  const fileIds = req.uploadedFiles ?? [];
  const videoIds = req.videos ?? [];
  if (!imageIds.length && !fileIds.length && !videoIds.length) return undefined;
  if (req.kind === 'ask' && (fileIds.length || videoIds.length)) {
    if (req.dayPlan || req.projectPlan) throw new Error('Planning requests take photos only. Remove the documents or videos and send again.');
    if (!deps.askAttachments?.enabled)
      throw new Error('This chat can only look at photos on this computer. Turn on the chat agent in the computer settings to share documents and videos here, or attach them in a coding chat.');
  }
  const store = deps.attachments;
  if (!store) throw new Error('Update Lucidity on your computer to send attachments.');
  const images = imageIds.length ? await store.images(imageIds) : undefined;
  const files = fileIds.length ? await store.metadata(fileIds) : undefined;
  for (const id of videoIds) {
    if (!deps.videos) throw new Error('Update Lucidity on your computer to attach videos.');
    const clip = await deps.videos.resolve(id);
    await store.adopt({ id, path: clip.path, name: clip.name });
  }
  const ids = [...imageIds, ...fileIds, ...videoIds];
  const attachments = await store.references(ids);
  // Bind before acceptance: an accepted frame must never name an attachment a device cannot read yet.
  const bound = await store.bind(ids, req.id);
  return { images, files, attachments, ids, bound };
}

/** Prepared uploads on a live instruction: vision bytes go to the model now, documents as paths, and
 *  every reference binds to the target turn so devices read it with that run's requestId. */
async function resolveSteering(req: Extract<HarnessRequest, { kind: 'steer' }>, deps: DispatchDeps):
  Promise<{ images?: HarnessImage[]; prompt: string; attachments?: ChatAttachment[]; ids: string[]; bound: string[]; uploadedImageIds: string[] }> {
  const imageIds = req.uploadedImages ?? [], fileIds = req.uploadedFiles ?? [];
  if (!imageIds.length && !fileIds.length) return { images: req.images, prompt: req.prompt, ids: [], bound: [], uploadedImageIds: [] };
  const store = deps.attachments;
  if (!store) throw new Error('Update Lucidity on your computer to send attachments.');
  const uploaded = imageIds.length ? await store.images(imageIds) : [];
  const context = fileIds.length ? await store.context(fileIds) : '';
  const ids = [...imageIds, ...fileIds];
  const attachments = await store.references(ids);
  const bound = await store.bind(ids, req.targetId);
  return { images: [...(req.images ?? []), ...uploaded], prompt: context ? `${req.prompt}\n\n${context}` : req.prompt, attachments, ids, bound, uploadedImageIds: imageIds };
}

/** Runs a control request that did not come through the relay, and returns what would have answered it. */
export async function answerControl(request: HarnessRequest,
  dispatch: (raw: string, send: DispatchDeps['send']) => Promise<void>, pass: DispatchDeps['send']) {
  // Stop answers with the turn's own frames, so it has no control reply to capture.
  let answer: Record<string, unknown> = { kind: 'control', requestId: request.id, accepted: true };
  await dispatch(JSON.stringify(request), frame => {
    const event = frame as Record<string, unknown>;
    if (event.requestId !== request.id) return pass(frame);
    answer = event.type === 'error' ? { kind: 'control', requestId: request.id, accepted: false, message: event.message } : event;
  });
  return answer;
}

/**
 * Route one raw wire message to the harness and emit the reply. Pure of any
 * socket/reconnect concern so it is unit-testable with a fake harness + a
 * capturing `send`. Unparseable input is dropped (no id to correlate a reply);
 * a mid-run failure becomes a correlated `error` stream event.
 */
export async function dispatchRequest(
  raw: string,
  deps: DispatchDeps,
): Promise<void> {
  const receivedAt = deps.recordAcceptance ? daemonCodeTrace.now() : undefined;
  let json: unknown;
  try {
    json = JSON.parse(raw);
  } catch {
    return;
  }
  const parsed = HarnessRequestSchema.safeParse(json);
  if (!parsed.success) {
    const invalid = json as { id?: unknown; kind?: unknown } | null;
    if (
      invalid?.kind === 'transcribe' &&
      typeof invalid.id === 'string' &&
      /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        invalid.id,
      )
    ) {
      deps.sendRaw({
        type: 'error',
        requestId: invalid.id,
        message: 'Use a supported audio recording under 10 MB.',
      });
    }
    return;
  }
  const req = parsed.data;
  if (receivedAt !== undefined && isOrdinaryCodeTraceRequest(req)) daemonCodeTrace.next(req.id, 'daemon_received', receivedAt);
  if (deps.recordAcceptance && req.kind === 'code' && req.scheduledTaskId) {
    deps.sendRaw({ type: 'error', requestId: req.id, message: 'Scheduled tasks must enter from the paired computer.' });
    return;
  }
  if (deps.recordAcceptance && req.kind === 'code' && (req.agentContinuationOf || req.agentMessage?.continuation || req.agentMessage?.dispatch?.source.revision !== undefined)) {
    deps.sendRaw({ type: 'error', requestId: req.id, message: 'Linked agent completions must be admitted by the local handoff service.' });
    return;
  }
  const execute = () => dispatchParsedRequest(req, deps);
  if (!deps.admission) return execute();
  try {
    const control = ['pull', 'cancel', 'permission', 'steer', 'queue-control', 'progress-check', 'attachment-read', 'attachment-peer', 'attachment-session'].includes(req.kind)
      || (req.kind === 'workspace-io' && ['terminalRead', 'terminalWrite', 'terminalResize', 'stopRun', 'shellList', 'shellStop'].includes(req.command.operation.action))
      || (req.kind === 'automation' && req.command.action === 'cancel');
    if (control) await deps.admission.control(execute);
    else await deps.admission.run(execute);
  } catch (error) {
    if (!(error instanceof WorkPausedError)) throw error;
    // Rejection must not write a terminal into an already accepted turn's log.
    deps.sendRaw({ type: 'error', requestId: req.id, code: 'daemon_updating', message: error.message });
  }
}

async function dispatchParsedRequest(req: HarnessRequest, deps: DispatchDeps): Promise<void> {
  const {
    harness,
    askContext,
    briefingContext,
    send: sendFrame,
    signal: outerSignal,
    inFlight,
    attention,
  } = deps;
  const log = deps.logger ?? ((m: string) => console.error(`[room] ${m}`));

  const structured = req.kind === 'ask' && (req.dayPlan ? 'day-plan' : req.projectPlan ? 'project-plan' : undefined);
  let deferTerminal = false;
  let terminal: Record<string, unknown> | undefined;
  let resultBuffered = false;
  const send = (frame: unknown) => {
    const event = frame as Record<string, unknown>;
    if (deferTerminal && event?.requestId === req.id && (['done', 'error', 'cancelled'].includes(String(event.type)) || ['ask', 'briefing', 'attention'].includes(String(event.kind)))) {
      if (!terminal) {
        terminal = event;
        if (req.kind === 'code') {
          resultBuffered = !signal?.aborted;
          const controller = inFlight?.get(req.id);
          if (controller) finishTurn(controller);
        }
      }
      return;
    }
    sendFrame(structured ? { ...event, purpose: structured } : frame);
  };
  if (req.kind === 'voice-capture' || req.kind === 'voice-capture-status') {
    try {
      if (!deps.captures)
        throw new Error(
          'Update Lucidity on your computer to receive Watch recordings.',
        );
      // Existing receipts remain readable even if the provider later signs out.
      const previous = deps.captures.status(req.credentialId, req.captureId);
      if (req.kind === 'voice-capture' && !previous && deps.runtime) {
        for (const feature of ['transcribe', 'ask']) {
          const availability = computerAvailability(
            {
              type: 'presence',
              daemonConnected: true,
              runtime: deps.runtime(),
            },
            'online',
            feature,
          );
          if (!availability.canSend)
            throw new Error(`${availability.title}. ${availability.detail}`);
        }
      }
      const receipt =
        req.kind === 'voice-capture'
          ? deps.captures.submit(req.credentialId, {
              captureId: req.captureId,
              audio: req.audio,
            })
          : previous;
      send({ requestId: req.id, kind: 'voice-capture', receipt });
    } catch (error) {
      send({
        type: 'error',
        requestId: req.id,
        message:
          error instanceof Error
            ? error.message
            : 'Voice capture is unavailable.',
      });
    }
    return;
  }
  deps.telemetry?.record('request', req.kind, req.id);
  if (req.kind === 'queue-control') {
    try {
      if (!deps.turnQueue)
        throw new Error(
          'Update Lucidity on your computer to manage queued messages.',
        );
      if (req.action === 'draft') {
        if (req.senderKind !== 'human') throw new Error('Editing queued messages requires a human client.');
        const { uploadedFiles: fileIds, ...draft } = deps.turnQueue.draft(req.targetId, req.includeFiles, req.includeUploadedFiles);
        if (fileIds?.length && !deps.attachments) throw new Error('File uploads are unavailable on this computer.');
        const uploadedFiles = fileIds?.length ? await deps.attachments!.metadata(fileIds) : undefined;
        send({ kind: 'control', requestId: req.id, accepted: true, queuedDraft: { ...draft, ...(uploadedFiles ? { uploadedFiles } : {}) } });
        return;
      }
      if (req.action === 'reorder') {
        if (req.senderKind !== 'human' || !req.expectedOrder) throw new Error('Reordering requires the current human queue view.');
        deps.turnQueue.reorder(req.targetId, req.expectedOrder, req.beforeId);
      } else await deps.turnQueue.control(req.targetId, req.action, req.activeId, !!deps.steerLinkedReply && req.senderKind === 'human');
      if (req.action === 'steer' && req.activeId)
        deps.workspaces?.recordQueuedSteering(req.activeId, req.targetId);
      send({ kind: 'control', requestId: req.id, accepted: true });
    } catch (error) {
      send({
        kind: 'control',
        requestId: req.id,
        accepted: false,
        message: (error as Error).message,
        ...(error instanceof QueuedSteeringUnavailable ? { queueSteerUnavailable: error.reason } : {}),
      });
    }
    return;
  }
  if (
    deps.runtime &&
    !['pull', 'cancel', 'permission', 'steer'].includes(req.kind)
  ) {
    let provider: AgentProvider | undefined;
    try {
      provider = req.kind === 'ask' && req.dayPlan && !deps.runtime().features.includes('model-loadouts') ? deps.runtime().defaults.code :
        'resume' in req && req.resume
          ? decodeSession(req.resume).provider
          : 'provider' in req
            ? req.provider
            : undefined;
    } catch {
      send({
        type: 'error',
        requestId: req.id,
        message:
          'This conversation has an invalid provider session. Start a new conversation.',
      });
      return;
    }
    const availability = computerAvailability(
      { type: 'presence', daemonConnected: true, runtime: deps.runtime() },
      'online',
      req.kind === 'ask' && req.dayPlan ? 'day-plan'
        : ['attachment-read', 'attachment-delete', 'attachment-session'].includes(req.kind) ? 'chat-attachments'
          : req.kind === 'provider-accounts' && req.command.action === 'list' ? 'getConfig' : req.kind,
      provider,
    );
    if (!availability.canSend) {
      send({
        type: 'error',
        requestId: req.id,
        message: `${availability.title}. ${availability.detail}`,
      });
      return;
    }
  }

  // The phone shipped its flight-recorder ledger (#314). Join it to the turn log and write a
  // correlated incident bundle. Runs no model, so it's handled before the AbortController setup.
  if (req.kind === 'incident') {
    const bundle = buildIncidentBundle({
      ledger: req.ledger,
      turnLogs: deps.turnLogs,
      timeline: deps.telemetry?.recent() ?? [],
      machine: deps.machine ?? '',
      focusRequestId: req.focusRequestId,
      reason: req.reason,
      snapshot: req.snapshot,
      diag: req.diag,
      perf: req.perf,
    });
    const path = writeIncidentBundle(bundle, deps.incidentsDir);
    deps.telemetry?.record(
      'incident',
      bundle.summary,
      bundle.requestId ?? undefined,
    );
    send({
      requestId: req.id,
      kind: 'incident',
      written: path != null,
      ...(path ? { path } : {}),
      summary: bundle.summary,
    });
    return;
  }

  // The phone shipped a voice diagnostic capture ("Speak & Diagnose"). Write it beside the
  // incident bundles for a Claude session to pick apart. Runs no model, like the incident path.
  if (req.kind === 'voice-diag') {
    const path = writeVoiceDiagBundle(req);
    send({
      requestId: req.id,
      kind: 'voice-diag',
      written: path != null,
      ...(path ? { path } : {}),
    });
    return;
  }

  if (req.kind === 'progress-check') {
    try {
      if (!deps.progressChecks) throw new Error('Update Lucidity on your computer to check progress.');
      await deps.progressChecks.check(req.targetId);
      send({ kind: 'control', requestId: req.id, accepted: true });
    } catch (error) {
      send({ kind: 'control', requestId: req.id, accepted: false, message: (error as Error).message });
    }
    return;
  }
  if (req.kind === 'steer' || req.kind === 'permission') {
    const control = req;
    let steering: Awaited<ReturnType<typeof resolveSteering>> | undefined;
    try {
      if (control.kind === 'steer') steering = await resolveSteering(control, deps);
    } catch (error) {
      send({ kind: 'control', requestId: req.id, accepted: false, message: error instanceof Error ? error.message : 'Attachments are unavailable.' });
      return;
    }
    const result = deps.controls
      ? await deps.controls.once(req.id, JSON.stringify(req), async () => {
          if (control.kind === 'steer') {
            const target = deps.turnLogs.runtime.command(control.targetId);
            if (target?.kind === 'code' && target.agentContinuationOf) {
              if (control.senderKind !== 'human' || !deps.steerLinkedReply) throw new Error(STEER_UNAVAILABLE);
              await deps.steerLinkedReply(control.targetId, steering!.prompt, steering!.images, control.id);
            } else {
              await deps.controls!.steer(control.targetId, steering!.prompt, steering!.images, control.id);
            }
          } else
            deps.controls!.approve(
              control.targetId,
              control.approvalId,
              control.decision === 'allow',
            );
        })
      : {
          accepted: false,
          message: 'Live controls are unavailable on this daemon.',
        };
    if (req.kind === 'steer' && result.accepted)
      deps.workspaces?.recordOverviewSteering(req.targetId, req.id, req.prompt, steering?.images, req.imageOnly, steering?.attachments, steering?.uploadedImageIds);
    else if (req.kind === 'steer' && steering?.bound.length)
      await deps.attachments!.unbind(steering.bound, req.targetId).catch(() => {});
    const target = req.kind === 'steer' && result.accepted && deps.workspaces
      ? deps.turnLogs.runtime.command(req.targetId) : undefined;
    send({ kind: 'control', requestId: req.id, ...result,
      ...(target?.kind === 'code' ? { historyScope: { kind: 'code', repoId: target.repoId, workerId: target.workerId, mode: target.mode } } : {}) });
    return;
  }
  if (req.kind === 'attachment-peer') {
    try {
      if (!deps.attachmentPeers || !deps.attachments) throw Error('Peer unavailable');
      const answer = await deps.attachmentPeers.answer(req.id, req.computerId, req.offer);
      send({ kind: 'attachment-peer', requestId: req.id, answer });
    } catch {
      send({ type: 'error', requestId: req.id, message: 'Direct attachment transfer unavailable.' });
    }
    return;
  }
  if (req.kind === 'attachment-session') {
    // Only a device the relay admitted to this account's room can ask, so the token proves the account to the loopback routes.
    if (!deps.attachmentSessions) send({ type: 'error', requestId: req.id, message: 'Update Lucidity on your computer to open attachments locally.' });
    else send({ kind: 'attachment-session', requestId: req.id, ...deps.attachmentSessions.mint() });
    return;
  }
  if (req.kind === 'attachment-read' || req.kind === 'attachment-delete') {
    try {
      const store = deps.attachments;
      if (!store) throw new Error('Update Lucidity on your computer to open attachments.');
      // Bound to a retained request on this computer; an id alone opens nothing.
      const retained = (id: string) => !!deps.turnLogs.runtime.command(id) || deps.turnLogs.read(id).exists;
      if (req.kind === 'attachment-read') {
        const result = await store.read(req.command, retained);
        if (req.peerId && deps.attachmentPeers?.send(req.peerId, req.id, result.base64)) {
          send({ kind: 'attachment-read', requestId: req.id, direct: true, result: { ...result, base64: '' } });
        } else {
          send({ kind: 'attachment-read', requestId: req.id, result });
        }
      } else {
        const { attachment, refs } = await store.delete(req.command, retained);
        deps.turnLogs.runtime.markAttachmentDeleted(attachment.id, refs);
        send({ kind: 'attachment-delete', requestId: req.id, attachment });
      }
    } catch (error) {
      send({ type: 'error', requestId: req.id, message: error instanceof Error ? error.message : 'Attachment request failed.' });
    }
    return;
  }
  if (req.kind === 'file-upload') {
    try {
      if (!deps.attachments) throw new Error('Update Lucidity on your computer to upload files.');
      send({ kind: 'file-upload', requestId: req.id, receipt: await deps.attachments.command(req.command) });
    } catch (error) {
      send({ type: 'error', requestId: req.id, message: error instanceof Error ? error.message : 'File upload failed.', ...diskFailure(error) });
    }
    return;
  }
  if (req.kind === 'video-upload') {
    try {
      if (!deps.videos) throw new Error('Update Lucidity on your computer to attach videos.');
      send({ kind: 'video-upload', requestId: req.id, receipt: await deps.videos.command(req.command) });
    } catch (error) {
      send({ type: 'error', requestId: req.id, message: error instanceof Error ? error.message : 'Video upload failed.', ...diskFailure(error) });
    }
    return;
  }
  if (req.kind === 'mcp-status') {
    try {
      if (!deps.mcpStatus) throw new Error('MCP status is unavailable.');
      send({ kind: 'mcp-status', requestId: req.id, provider: req.provider, servers: await deps.mcpStatus(req.provider, req.context) });
    } catch {
      // Provider diagnostics can contain server configuration or credentials.
      send({ type: 'error', requestId: req.id, message: 'Could not check MCP connections. Try again.' });
    }
    return;
  }
  if (req.kind === 'commands') {
    try {
      if (!deps.commands)
        throw new Error('Update Lucidity on your computer to use commands.');
      send({
        kind: 'commands',
        requestId: req.id,
        provider: req.provider,
        commands: await deps.commands(req.provider, req.context),
      });
    } catch (error) {
      send({
        type: 'error',
        requestId: req.id,
        message:
          error instanceof Error ? error.message : 'Command discovery failed.',
      });
    }
    return;
  }
  if (req.kind === 'account-usage') {
    try {
      if (!deps.accountUsage) throw new Error('Account usage unavailable');
      send({ kind: 'account-usage', requestId: req.id, result: await deps.accountUsage(req.query) });
    } catch {
      send({ type: 'error', requestId: req.id, message: 'Could not verify usage for this workspace.' });
    }
    return;
  }
  if (req.kind === 'usage') {
    try {
      if (!deps.usage) throw new Error('Usage is unavailable.');
      send({ kind: 'usage', requestId: req.id, usage: await deps.usage(req.provider) });
    } catch {
      send({ type: 'error', requestId: req.id, message: 'Usage is unavailable. Try again in a moment.' });
    }
    return;
  }
  if (req.kind === 'provider-accounts') {
    try {
      if (!deps.providerAccounts) throw new Error('Update Lucidity on your computer to manage AI accounts.');
      send({ kind: 'provider-accounts', requestId: req.id, accounts: await deps.providerAccounts(req.command) });
    } catch (error) {
      send({ type: 'error', requestId: req.id, message: error instanceof Error ? error.message : 'Account settings are unavailable.' });
    }
    return;
  }
  if (req.kind === 'models') {
    try {
      send({
        kind: 'models',
        requestId: req.id,
        provider: req.provider,
        models: (await deps.models?.(req.provider, req.context, req.sessionId)) ?? [],
      });
    } catch (error) {
      send({
        type: 'error',
        requestId: req.id,
        message:
          error instanceof Error ? error.message : 'Model discovery failed.',
      });
    }
    return;
  }

  if (req.kind === 'cancel') {
    const controller = inFlight?.get(req.targetId);
    if (controller) {
      requestTurnStop(deps.turnLogs.runtime, req.targetId, controller, {
        // Owner controls arrive through the paired room, not through the internal queue.
        actor: deps.recordAcceptance && req.senderKind === 'human' ? 'owner' : 'unknown',
      });
      // Dispatch publishes cancellation after the provider and workspace are released.
    } else if (!await deps.turnQueue?.cancelWaiting(req.targetId)) {
      await deps.controls?.interrupt(req.targetId);
      // Completion can beat Stop while its terminal frame is lost in transit. Replay
      // the actual outcome so the phone settles without rewriting finished work.
      const state = deps.turnLogs.read(req.targetId);
      if (state.terminated) {
        log(`stop for finished turn ${req.targetId}: replaying its ${state.frames.length} frames`);
        for (const frame of state.frames) deps.sendRaw(frame);
      }
    }
    return;
  }

  // Re-fetch an interrupted turn from its durable log. Runs no model, so it's handled
  // before the AbortController setup. Everything replays under `targetId` (never this
  // request's own id), so the phone routes frames back to the existing turn.
  if (req.kind === 'pull') {
    const { turnLogs, sendRaw } = deps;
    const state = turnLogs.read(req.targetId, req.sinceSeq);
    if (!state.exists) {
      // Evicted (>24h) or never existed — tell the phone so it can settle + offer Resend.
      sendRaw({
        type: 'error',
        requestId: req.targetId,
        message: 'This turn is no longer available to resume.',
      });
      return;
    }
    // The phone is still waiting on a turn this computer already finished: its last frame was
    // lost on the way. Worth a line, it is the only trace on this side of that failure (#505).
    if (state.terminated && state.frames.length)
      log(`pull for finished turn ${req.targetId}: phone had seq ${req.sinceSeq} of ${state.maxSeq}`);
    // Replay the gap verbatim (already logged; don't re-log).
    for (const frame of state.frames) sendRaw(frame);
    if (!state.terminated) deps.turnQueue?.confirm(req.targetId);
    // A phone may already have every logged frame while the turn waits for its
    // decision. Reconfirm that live approval with a new sequence so reconnect
    // restores its controls instead of waiting forever for another model token.
    if (!state.terminated && inFlight?.has(req.targetId))
      deps.controls?.publishPending(req.targetId);
    return;
  }

  if ((req.kind === 'ask' || req.kind === 'code') && req.queue) {
    try {
      if (!deps.turnQueue)
        throw new Error('Update Lucidity on your computer to queue messages.');
      const resolved = await resolveAttachments(req, deps);
      if (req.kind === 'code' && req.expectedConversationRevision !== undefined && !deps.turnLogs.runtime.command(req.id)) {
        const workspace = deps.workspaces?.editorWorkspace({ repoId: req.repoId, workerId: req.workerId, checkout: req.mode === 'in-place' }, true);
        if (!workspace || workspace.revision !== req.expectedConversationRevision)
          throw new Error('This conversation changed before your message arrived. Remove the saved message and send it in the current conversation.');
      }
      try {
        deps.turnQueue.enqueue(req, resolved?.images, resolved?.files, resolved?.attachments);
      } catch (error) {
        // Release only this admission's new bindings, and nothing once the request is on record.
        if (resolved?.bound.length && !deps.turnLogs.runtime.command(req.id)) await deps.attachments!.unbind(resolved.bound, req.id).catch(() => {});
        throw error;
      }
    } catch (error) {
      send({
        type: 'error',
        requestId: req.id,
        message: (error as Error).message,
        ...diskFailure(error),
      });
    }
    return;
  }

  if (
    deps.recordAcceptance &&
    ['ask', 'code', 'briefing', 'attention', 'clone'].includes(
      req.kind,
    )
  ) {
    try {
      deps.turnLogs.read(req.id); // Adopt legacy receipts before admission.
      const resolved = await resolveAttachments(req, deps);
      let receipt: ReturnType<typeof deps.turnLogs.runtime.accept>;
      try {
        receipt = deps.turnLogs.runtime.accept(req, undefined, resolved?.images, resolved?.files, resolved?.attachments);
      } catch (error) {
        // Release only this admission's new bindings, and nothing once the request is on record.
        if (resolved?.bound.length && !deps.turnLogs.runtime.command(req.id)) await deps.attachments!.unbind(resolved.bound, req.id).catch(() => {});
        throw error;
      }
      for (const frame of receipt.frames) deps.sendRaw(frame);
      if (receipt.duplicate || inFlight?.has(req.id)) return;
    } catch (error) {
      deps.sendRaw({ type: 'error', requestId: req.id,
        message: `Cannot accept this request safely: ${error instanceof Error ? error.message : String(error)}`,
        ...diskFailure(error) });
      return;
    }
  }

  // Own abort controller per request, combined with the daemon-shutdown signal, so a
  // `cancel` message (stop button) can kill just this run without affecting others.
  const ownController = new AbortController();
  const signal = combineSignals(outerSignal, ownController.signal);
  inFlight?.set(req.id, ownController);
  deferTerminal = true;

  // Wait for the lane INSIDE the try, and after `inFlight.set` above — a turn waiting its turn
  // must still be cancellable, and the `signal?.aborted` checks below mean a cancel that lands
  // while queued drops the run instead of starting it late.
  const onLane = <T>(lane: string, fn: () => Promise<T>): Promise<T> =>
    deps.queue
      ? deps.queue.run(lane, () =>
          signal?.aborted ? Promise.resolve(undefined as T) : fn(),
        )
      : signal?.aborted
        ? Promise.resolve(undefined as T)
        : fn();

  try {
    if (req.kind === 'ask') {
      await onLane('room:ask', async () => {
        // Documents and clips were admitted at acceptance only if this computer's chat agent can read files.
        const attachmentContext = [
          req.videos?.length
            ? await (deps.askAttachments?.videoContext ? deps.askAttachments.videoContext(req.videos, signal) : Promise.reject(new Error('Video attachments are unavailable in this chat.')))
            : '',
          req.uploadedFiles?.length
            ? await (deps.askAttachments?.context ? deps.askAttachments.context(req.uploadedFiles) : Promise.reject(new Error('Document attachments are unavailable in this chat.')))
            : '',
        ].filter(Boolean).join('\n\n');
        const base = {
          spoken: req.prompt.endsWith(withSpokenReplyNudge('')),
          ...(structured ? { user: { name: '' } } : await askContext(req.prompt)),
          prompt: `${req.handoff && !req.resume && !structured
            ? handoffPrompt(req.prompt, req.handoff, { coding: false })
            : req.prompt}${attachmentContext ? `\n\n${attachmentContext}` : ''}`,
          provider: req.resume ? undefined : req.provider,
          modelPreferences: structured ? undefined : req.modelPreferences,
          projectPlan: req.projectPlan,
          dayPlan: req.dayPlan,
          images: deps.turnLogs.runtime.images(req),
          requestId: req.id,
          onApproval: deps.controls
            ? (approval: import('@lucidity/runtime').ExecutorApproval) =>
                deps.controls!.request(req.id, approval, signal, send)
            : undefined,
          signal,
        };
        if (req.stream) {
          // Set once we abandon the resume and answer fresh, so the `done` we emit then is
          // flagged as memoryless for the phone. Read by `onEvent` at emit time.
          let freshStart = false;
          const onEvent = (ev: ExecutorStreamEvent) =>
            sendStreamEvent(send, req.id, ev, freshStart);
          // Self-heal a dead resume handle: Claude Code's --resume fails silently
          // (no result event) when the session id is stale/pruned or predates a cwd
          // change — and it *hangs* rather than ending, so we bound the resumed
          // attempt with a first-output deadline. Yields nothing in time → retry once
          // fresh so the turn still lands and a new session id is captured. A user
          // cancel (`signal.aborted`) must not retry. Mirrors runCodeTurn.
          const resumed = req.resume && !structured
            ? await consumeResumed(
                (sig) =>
                  harness.askStream({
                    ...base,
                    resume: req.resume,
                    signal: sig,
                  }),
                onEvent,
                {
                  signal,
                  deadlineMs: deps.resumeDeadlineMs ?? RESUME_FIRST_OUTPUT_MS,
                  // A resume that errors before output (session pruned, or created under a
                  // different cwd) is a dead handle, not a real failure — fall through to fresh.
                  recoverErrors: !harness.strictResume,
                  strict: harness.strictResume,
                },
              )
            : false;
          if (!resumed && !signal?.aborted) {
            freshStart = Boolean(req.resume); // only a "reset" if the user expected continuity
            for await (const ev of harness.askStream({
              ...base,
              resume: undefined,
            }))
              onEvent(ev);
          }
        } else {
          const reply = await harness.ask({ ...base, resume: structured ? undefined : req.resume });
          send({
            requestId: req.id,
            kind: 'ask',
            text: reply.text,
            sessionId: reply.sessionId,
            costUsd: reply.costUsd,
          });
        }
      });
    } else if (req.kind === 'briefing') {
      const input = { ...(await briefingContext()), signal };
      if (req.stream) {
        for await (const ev of harness.briefingStream(input))
          sendStreamEvent(send, req.id, ev);
      } else {
        const reply = await harness.briefing(input);
        send({
          requestId: req.id,
          kind: 'briefing',
          text: reply.text,
          costUsd: reply.costUsd,
        });
      }
    } else if (req.kind === 'attention') {
      // The Dashboard asking for its board (#320). Serve the cached one when it's recent enough
      // — the screen fetches on every open, and spending a model turn to re-say what Lucid said
      // four minutes ago is pure cost. Pull-to-refresh sets `refresh` to bypass that.
      const cached = attention?.latest();
      const fresh =
        cached &&
        Date.now() - new Date(cached.writtenAt).getTime() < BOARD_CACHE_MS;
      const cachedReply = cached
        ? { boards: cached.boards, writtenAt: cached.writtenAt }
        : null;
      if (cached && fresh && !req.refresh) {
        send({ requestId: req.id, kind: 'attention', board: cachedReply });
      } else {
        const writtenAt = new Date();
        let composed: {
          boards: AttentionBoardEntry[];
          writtenAt: string;
        } | null = null;
        try {
          const reply = await harness.attentionBoard({
            ...(await briefingContext()),
            signal,
          });
          // publish() rather than replying alone: it caches for the next pull and pushes to any
          // other device, so boards composed for one phone aren't invisible to the rest.
          if (reply.boards.length) {
            attention?.publish(reply.boards, writtenAt);
            composed = {
              boards: reply.boards,
              writtenAt: writtenAt.toISOString(),
            };
          }
        } catch (err) {
          log(
            `attention board failed: ${err instanceof Error ? err.message : String(err)}`,
          );
        }
        // Null leaves the phone's cached boards alone — a failed refresh shouldn't blank the
        // Deck. Falls back to whatever was cached here if the compose produced nothing.
        send({
          requestId: req.id,
          kind: 'attention',
          board: composed ?? cachedReply,
        });
      }
    } else if (req.kind === 'journal') {
      const result = await harness.journal({
        limit: req.limit,
        before: req.before,
      });
      send({
        requestId: req.id,
        kind: 'journal',
        entries: result.entries,
        nextBefore: result.nextBefore,
      });
    } else if (req.kind === 'recall') {
      if (!deps.recallService) throw new Error('Update Lucidity on your computer to read recalled sources.');
      send({ requestId: req.id, kind: 'recall', result: await recallCommand(deps.recallService, req.command) });
    } else if (req.kind === 'workspace-io') {
      if (req.senderKind !== 'human') throw new Error('Desktop workspace controls require a human client.');
      if (!deps.workspaceIO) throw new Error('Update Lucidity on your paired computer to use desktop workspace tools.');
      send({ requestId: req.id, kind: 'workspace-io', result: await deps.workspaceIO(req.command) });
    } else if (req.kind === 'workspaces') {
      if (!deps.workspaces) throw new Error('Update Lucidity on the computer to use persistent workers.');
      if (req.command.action === 'set-orchestration-mode' && req.senderKind !== 'human')
        throw new Error('Only a person can change the conversation mode.');
      if (req.command.action === 'create-role' && req.senderKind !== 'human')
        throw new Error('Agents create workers with a handoff. Only a person can add one from the sidebar.');
      if (req.command.action === 'continue-run') {
        if (!deps.turnQueue) throw new Error('The computer queue is unavailable.');
        deps.turnQueue.enqueue(deps.workspaces.continuation(req.command));
      }
      send({ requestId: req.id, kind: 'workspaces', snapshot: await deps.workspaces.command(req.command, req.id) });
    } else if (req.kind === 'repos') {
      send({
        requestId: req.id,
        kind: 'repos',
        repos: (await deps.listRepos?.()) ?? [],
      });
    } else if (req.kind === 'prs') {
      const r = (await deps.listPrs?.(req.repoId, req.mode)) ?? { prs: [] };
      send({
        requestId: req.id,
        kind: 'prs',
        branch: r.branch,
        prs: r.prs,
        error: r.error,
      });
    } else if (req.kind === 'clone-repository') {
      if (!deps.cloneRepository) throw new Error('Update Lucidity on your computer to clone repositories from here.');
      if (!req.plan && req.senderKind !== 'human') throw new Error('Cloning a repository requires a human client.');
      const result = await deps.cloneRepository({ source: req.source, root: req.root, plan: req.plan }, signal);
      send({ requestId: req.id, kind: 'clone-repository', ...result });
    } else if (req.kind === 'clone') {
      if (deps.cloneHandler)
        await deps.cloneHandler({ id: req.id, url: req.url }, { send, signal });
      else
        send({
          type: 'error',
          requestId: req.id,
          message: 'Cloning is not enabled on this daemon yet.',
        });
    } else if (req.kind === 'transcribe') {
      if (!deps.speech)
        throw new Error(
          'Speech recognition is not installed on this computer.',
        );
      const transcript = await onLane('speech', () =>
        deps.speech!.transcribe(req.audio, signal),
      );
      send({ requestId: req.id, kind: 'transcription', transcript });
    } else if (req.kind === 'getAutomations' || req.kind === 'automation') {
      if (!deps.automations)
        throw new Error('Update Lucidity on your computer to use automations.');
      const snapshot =
        req.kind === 'getAutomations'
          ? deps.automations.snapshot(req)
          : await deps.automations.command(req.command);
      send({ requestId: req.id, kind: 'automations', snapshot });
    } else if (req.kind === 'getConfig') {
      // Daemon Settings read: reply with the redacted config (secrets stripped).
      if (deps.getConfig)
        send({ requestId: req.id, kind: 'config', config: deps.getConfig(),
          ...(req.connectionHealth ? { connectionHealth: deps.connectionHealth?.(req.connectionHealth) } : {}) });
      else
        send({
          type: 'error',
          requestId: req.id,
          message: 'Config is not available on this daemon.',
        });
    } else if (req.kind === 'setConfig') {
      // Daemon Settings write: persist + live-apply, ack with the new config, THEN (if the
      // patch touched a boot-wired field and a restart was requested) relaunch — the ack
      // must go out before the socket drops, so requestRestart runs after send.
      if (!deps.setConfig) {
        send({
          type: 'error',
          requestId: req.id,
          message: 'Editing config is not available on this daemon.',
        });
      } else {
        const r = deps.setConfig(req.patch, req.restart ?? false);
        send({
          requestId: req.id,
          kind: 'config',
          config: r.config,
          needsRestart: r.needsRestart,
          restarting: r.restarting,
        });
        if (r.restarting) deps.requestRestart?.();
      }
    } else if (deps.codeHandler) {
      // Per-worktree lane: two turns sharing a worktree/cwd must serialize, but genuinely
      // independent work runs in parallel. The bare repo session and each worktree
      // (`workerId`) own separate worktrees, so each gets its own lane — a phone turn drilled
      // into worker A can't collide with worker B, and a bare turn keeps today's exact key.
      const lane = req.workerId
        ? `room:code:${req.repoId}:${req.workerId}`
        : `room:code:${req.repoId}`;
      await onLane(lane, () =>
        deps.codeHandler!(
          {
            id: req.id,
            ...(req.agentMessage ? { agentMessage: req.agentMessage, senderKind: req.senderKind } : {}),
            ...(req.agentContinuationOf ? { agentContinuationOf: req.agentContinuationOf, senderKind: req.senderKind } : {}),
            ...(req.teamRequest ? { teamRequest: req.teamRequest, senderKind: req.senderKind } : {}),
            ...(req.scheduledTaskId ? { scheduledTaskId: req.scheduledTaskId, senderKind: req.senderKind } : {}),
            repoId: req.repoId,
            prompt: req.prompt,
            ...(req.replyTo ? { replyTo: req.replyTo } : {}),
            ...(deps.turnQueue?.pendingAfter(req.id) !== undefined ? { queuedFollowUps: deps.turnQueue.pendingAfter(req.id) } : {}),
            ...(deps.turnQueue?.batchFor(req.id) ? { batch: deps.turnQueue.batchFor(req.id) } : {}),
            images: deps.turnLogs.runtime.images(req),
            ...(req.files?.length ? { files: req.files } : {}),
            ...(req.uploadedFiles?.length ? { uploadedFiles: req.uploadedFiles } : {}),
            ...(req.videos?.length ? { videos: req.videos } : {}),
            resume: req.resume,
            provider: req.provider,
            ...(req.fastMode ? { fastMode: req.fastMode } : {}),
            handoff: req.handoff,
            mode: req.mode,
            expectedBranch: req.expectedBranch,
            workerId: req.workerId,
            ...(req.recoveryOf ? { recoveryOf: req.recoveryOf } : {}),
          },
          { send, signal, ...(deps.hold ? { hold: deps.hold } : {}),
            ...(deps.backgroundWait ? { backgroundWait: deps.backgroundWait } : {}) },
        ),
      );
    } else {
      send({
        type: 'error',
        requestId: req.id,
        message: 'Coding is not enabled on this daemon yet.',
      });
    }
  } catch (err) {
    // A deadline/cancel abort surfaces as an AbortError ("The operation was aborted").
    // Never forward that literal text to the phone — end the turn quietly instead.
    if (isAbortError(err)) {
      send({ type: 'cancelled', requestId: req.id });
      return;
    }
    const message = err instanceof Error ? err.message : String(err);
    deps.telemetry?.record('dispatch-error', message, req.id);
    send({ type: 'error', requestId: req.id, message, ...providerErrorFields(err),
      ...((err as { code?: unknown })?.code === WORKTREE_UNAVAILABLE_CODE ? { code: WORKTREE_UNAVAILABLE_CODE } : {}) });
  } finally {
    deps.controls?.end(req.id);
    inFlight?.delete(req.id);
    deferTerminal = false;
    if (signal?.aborted && !resultBuffered && !(req.kind === 'code' && terminal?.type === 'done')) {
      if (req.kind === 'code' && outerSignal?.aborted && !ownController.signal.aborted)
        recordObservedStop(deps.turnLogs.runtime, req.id, 'system');
      send({ type: 'cancelled', requestId: req.id });
    }
    else if (terminal) send(terminal);
    if (req.kind === 'code') deps.workspaces?.refreshOverview(req);
  }
}

export type RelayStatus = 'initializing' | 'connecting' | 'registering' | 'ready'
  | 'authentication' | 'compatibility' | 'registration_failed' | 'network' | 'stopped';

export interface RoomClientOptions {
  providerReachable?: (provider: import('@lucidity/shared').ComputerProvider) => Promise<boolean>;
  skipStoppedCode?: (request: import('@lucidity/shared').CodeRequest) => boolean;
  /** Experimental controller observation. Without a trusted issuer, writes and receipts remain denied. */
  verifiedCodeController?: Pick<ConstructorParameters<typeof VerifiedCodeAdmission>[0], 'authority'> & {
    /** Same-Mac writes keep the last named holder while the relay is away. */
    retainHolder?: boolean;
  };
  codeOrigin?: CodeOrigin;
  modelLoadouts?: boolean;
  workspaceIO?: (command: WorkspaceIOCommand) => Promise<unknown>;
  memoryContext?: (query?: string) => Promise<string | undefined>;
  recallService?: RecallBackend;
  recall?: (query: string) => Promise<string | undefined>;
  updateReadiness?: {
    status?: (state: RelayStatus) => void;
    observed?: () => void;
    /** Development refreshes probe readiness without managed client admission. */
    managed: boolean;
    version: string;
    changed: (ready: boolean, capabilities?: { computerId: string; features: string[] }, closeCode?: number) => void;
  };
  admission?: WorkAdmission;
  videos?: VideoStore;
  attachments?: AttachmentStore;
  attachmentSessions?: AttachmentSessions;
  /** Ask can use documents and clips only when the chat agent gives it file tools. */
  askAttachments?: { enabled: boolean; context?: (ids: string[]) => Promise<string>; videoContext?: (ids: string[], signal?: AbortSignal) => Promise<string> };
  workspaces?: WorkspaceRegistry;
  speech?: SpeechService;
  capturesDir?: string;
  computerId?: string;
  installationProof?: string;
  providerHealth?: () => { claude: ProviderHealth; codex: ProviderHealth };
  onProviderHealth?: (listener: () => void) => () => void;
  progressChecks?: CodingProgressChecks;
  controls?: AgentControls;
  steerLinkedReply?: AgentControls['steer'];
  providerAccounts?: (command: ProviderAccountCommand) => Promise<ProviderAccountsView>;
  models?: (provider: AgentProvider, context?: AgentCommandContext, sessionId?: string) => Promise<ExecutorModel[]>;
  accountUsage?: (query: AccountUsageQuery) => Promise<AccountUsageResult>;
  usage?: (provider: AgentProvider) => Promise<import('@lucidity/shared').AiUsage>;
  commands?: (provider: AgentProvider, context?: AgentCommandContext) => Promise<AgentCommandOption[]>;
  mcpStatus?: (provider: AgentProvider, context?: AgentCommandContext) => Promise<import('@lucidity/shared').AgentMcpServer[]>;
  config: DaemonConfig;
  harness: LucidHarness;
  vault: Vault;
  /** Daemon-shutdown signal; aborts in-flight runs and stops reconnecting. */
  signal?: AbortSignal;
  /** How long one dial may wait for the relay's upgrade reply. Tests shorten it. */
  handshakeTimeoutMs?: number;
  logger?: (msg: string) => void;
  /** Handle `code` turns (M7). Absent → coding disabled. */
  /** The model choices a queued Code message would run with, compared before a turn is ended early. */
  turnSettings?: (request: Extract<HarnessRequest, { kind: 'code' }>) => string;
  codeHandler?: CodeHandler;
  /** Serialises room turns per lane — see `DispatchDeps.queue`. Share the daemon's one instance
   *  so room turns also serialise against scheduled briefings and the local chat server. */
  queue?: LaneQueue;
  /** Handle `clone` turns (#78). Absent → phone cloning disabled. */
  cloneHandler?: CloneHandler;
  cloneRepository?: CloneRepositoryHandler;
  /** Read the daemon's redacted config for the phone's Daemon Settings screen. */
  getConfig?: () => DaemonConfigView;
  connectionHealth?: DispatchDeps['connectionHealth'];
  automations?: AutomationService;
  /** Persist + live-apply a config patch from Daemon Settings; reports restart intent. */
  setConfig?: (
    patch: DaemonConfigPatch,
    restart: boolean,
  ) => { config: DaemonConfigView; needsRestart: boolean; restarting: boolean };
  /** Relaunch the daemon (launchd) to apply boot-wired config changes. */
  requestRestart?: () => void;
  /** Durable per-turn logs for recovery. Defaults to a fresh store on the standard dir;
   *  the daemon passes its own so it can also schedule pruning. */
  turnLogs?: TurnLogStore;
  /** The Dashboard's attention board (#320). Also the thing this client hands its sender to, so
   *  a scheduled job can push a board once the socket is up. */
  attention?: AttentionPublisher;
  /** Where incident bundles are written (#314). Defaults to `~/.lucidity/incidents`; a test
   *  points it at a throwaway dir so it never touches the real one. */
  incidentsDir?: string;
}

export interface RoomClientHandle {
  verifiedCodeAdmission?: Pick<VerifiedCodeAdmission, 'fence' | 'route'> & Pick<RelayCodeController, 'holder'> &
    { act(request: import('@lucidity/shared').HarnessRequest): Promise<Record<string, unknown>> };
  enqueueCode(request: import('@lucidity/shared').CodeRequest): void;
  /** Cancel a queued agent turn unless it has already started. Resolves whether it was cancelled. */
  cancelQueued(id: string): Promise<boolean>;
  stopActiveAgentTurn(id: string, attribution: StopAttribution): boolean;
  /** Steer a queued agent message into the turn running in its conversation. Resolves the joined
   * turn's ID, or undefined when nothing is running and the message stays queued. */
  steerQueued(id: string, joining?: (activeId: string) => void): Promise<string | undefined>;
  /** Start batch mode in a queued agent message's conversation. */
  batchQueued(id: string): void;
  /** Read-only view of what waits in a Code conversation's queue. */
  waitingIn(scope: Parameters<DurableTurnQueue['waitingIn']>[0]): ReturnType<DurableTurnQueue['waitingIn']>;
  stop(): void;
  drain(): Promise<void>;
  /**
   * Send an unsolicited frame to the phone (#320).
   *
   * The escape hatch for things that aren't replies — the attention board is the first. Uses the
   * raw sender, not the turn-aware one: an unsolicited frame has no `requestId`, so there's no
   * turn to log it against and nothing to stamp a `seq` on.
   *
   * Silently drops when the socket is down. That's the honest behaviour rather than a queue: the
   * relay won't buffer a requestId-less frame either, and every producer recomposes on its next
   * trigger, so a missed push heals instead of needing to be replayed.
   */
  push(frame: unknown): boolean;
  /**
   * Recompute the repo list and push it unsolicited (#121 follow-up). The branch watcher calls
   * this when the Mac's checkout moves, so the phone's header refreshes near-instantly instead of
   * waiting for its next `repos` poll.
   */
  pushRepos(): Promise<void>;
}

const MAX_BACKOFF_MS = 30_000;

// Last-resort re-dial watchdog. Reconnection used to hang off exactly ONE event — 'close' —
// so any path that skipped it left the daemon alive but permanently out of the room, with the
// phone showing "Connecting to Mac Mini…" forever. Seen for real on a Wi-Fi switch: a bare
// `socket error:` with no message, no 'close' after it, and nothing re-dialed for 11 minutes
// until the daemon was kicked by hand. The half-open heartbeat (#146) can't save that case —
// it only ticks while readyState is OPEN. So we also sweep on a timer and re-dial whenever no
// live socket exists and no attempt is already armed.
const REDIAL_WATCHDOG_MS = 30_000;

// A network switch after TCP connects but before the upgrade reply leaves the socket CONNECTING
// with no 'close' or 'error'. needsRedial treats that as a live dial and the heartbeat has not
// started, so only a limit on the handshake itself gets the daemon back into the room.
const HANDSHAKE_TIMEOUT_MS = 15_000;

/**
 * Should we dial again right now? Pure so the "daemon never came back" class of bug is
 * testable without a socket: `readyState` is the current socket's (undefined = no socket).
 */
export function needsRedial(state: {
  stopped: boolean;
  readyState?: number;
  reconnectPending: boolean;
}): boolean {
  if (state.stopped || state.reconnectPending) return false;
  return (
    state.readyState !== WebSocket.OPEN &&
    state.readyState !== WebSocket.CONNECTING
  );
}

// Client-side liveness watchdog (#146). The `ws` package auto-answers the server's
// protocol pings, so the SERVER always sees us as alive — but nothing tells the daemon
// when its OWN socket has gone half-open (the Mac's Wi-Fi dropped or its LAN IP changed,
// leaving a zombie ESTABLISHED socket the OS never RSTs). No 'close'/'error' ever fires,
// so the server reaps that socket in ~15s and the phone shows daemon=false while the
// daemon sits "connected" forever and never re-dials. So we ping on our own interval and
// force a reconnect when pings go unanswered. 15s matches the server's sweep cadence; two
// missed pongs ≈ 30-45s of silence before we terminate — tolerant of one dropped pong.
const HEARTBEAT_MS = 15_000;
const DEAD_AFTER_MISSES = 2;

/** The tiny `ws` surface the heartbeat drives — kept minimal so it's unit-testable with a fake. */
export interface HeartbeatSocket {
  ping(): void;
  terminate(): void;
}

export interface Heartbeat {
  /** Mark the socket alive. Call on every inbound frame, pong included. */
  markAlive(): void;
  /** One watchdog interval: terminate a silent socket, else send the next ping. */
  tick(): void;
}

/**
 * Build a liveness watchdog for one open socket. Each {@link Heartbeat.tick} either
 * forces the socket closed (once `deadAfterMisses` pings have gone unanswered — the
 * signature of a half-open zombie) or sends the next ping; {@link Heartbeat.markAlive}
 * resets the miss counter. `terminate()` surfaces as the socket's `close`, which drives
 * the existing backoff reconnect.
 */
export function createHeartbeat(
  socket: HeartbeatSocket,
  deadAfterMisses = DEAD_AFTER_MISSES,
): Heartbeat {
  let missed = 0;
  return {
    markAlive() {
      missed = 0;
    },
    tick() {
      if (missed >= deadAfterMisses) {
        socket.terminate();
        return;
      }
      missed++;
      socket.ping();
    },
  };
}

/** Build the daemon's room URL from the API base, upgrading the scheme to ws/wss.
 *  `machine` is advertised to the server for the phone's presence UI. */
export function roomUrl(apiUrl: string, machine?: string): string {
  const u = new URL('/api/room', apiUrl);
  u.protocol = u.protocol === 'https:' ? 'wss:' : 'ws:';
  u.searchParams.set('role', 'daemon');
  if (machine) u.searchParams.set('machine', machine);
  return u.toString();
}

/**
 * Start the room client. Returns a handle whose `stop()` closes the socket and
 * halts reconnection. Also stops automatically if `signal` aborts.
 */
export function startRoomClient(opts: RoomClientOptions): RoomClientHandle {
  const {
    config,
    harness,
    vault,
    signal,
    codeHandler,
    cloneHandler,
    cloneRepository,
    queue,
    getConfig,
    setConfig,
    requestRestart,
  } = opts;
  const log = opts.logger ?? ((m: string) => console.error(`[room] ${m}`));
  const identity = opts.computerId ?? computerId();
  const observeController = !!opts.verifiedCodeController && opts.updateReadiness?.managed === true &&
    !!opts.workspaces && !!opts.admission && isHostedApiUrl(config.apiUrl) && /^luc_pc_[a-f0-9]{64}$/.test(config.apiKey);
  const url =
    roomUrl(config.apiUrl, config.machineName) +
    `&device=${encodeURIComponent(identity)}` + (opts.updateReadiness ? '&registration=routed' : '') +
    (observeController ? '&codeController=1' : '');
  const askContext = (query?: string) => loadAskContext(config, vault, query, opts.recall, opts.memoryContext);
  const briefingContext = () => loadBriefingContext(config, vault, opts.memoryContext);
  const turnLogs = opts.turnLogs ?? new TurnLogStore();
  const executionLanes = queue ?? new LaneQueue();
  // The daemon's side of an incident bundle (#314): a rolling connection timeline the
  // `incident` handler joins to the turn log. In-memory — the durable evidence is the turn log.
  const telemetry = new RoomTelemetry();

  let stopped = false;
  let socket: WebSocket | null = null;
  let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  let attempt = 0;
  // Survives reconnects — an in-flight run outlives a dropped socket, so a `cancel`
  // sent after re-dialing must still be able to find and abort it.
  const inFlight = new Map<string, AbortController>();
  let durableQueue: DurableTurnQueue | undefined;
  let captures: VoiceCaptureService | undefined;

  // Send to whatever socket is CURRENT, read fresh each call — an in-flight turn started
  // on a socket that later dropped must deliver its remaining frames to the reconnected
  // socket, not the dead closure it began with (the frames are also in the turn log, so a
  // gap the phone missed is still pullable).
  const sendRaw = (obj: unknown): boolean => {
    if (!socket || socket.readyState !== WebSocket.OPEN) return false;
    socket.send(JSON.stringify(obj));
    return true;
  };
  const codingActivity = new CodingActivityTracker(identity, sendRaw);
  const activityTimer = setInterval(() => codingActivity.publish(), 60_000);
  activityTimer.unref?.();
  const publishComputer = () =>
    sendRaw({
      type: 'computer_hello',
      id: identity,
      name: config.machineName,
      runtime: computerRuntime(opts),
    });
  const unsubscribeHealth = opts.onProviderHealth?.(() => {
    publishComputer();
    durableQueue?.wake();
  });
  // The turn-aware send: a recoverable stream frame is logged (and stamped with `seq`)
  // before it goes on the wire; everything else (buffered `kind` replies, control frames)
  // passes through verbatim, unlogged.
  const turnSend = (obj: unknown): void => {
    if (obj && typeof obj === 'object') {
      const rec = obj as Record<string, unknown>;
      if (
        typeof rec.type === 'string' &&
        STREAM_EVENT_TYPES.has(rec.type) &&
        typeof rec.requestId === 'string'
      ) {
        const requestId = rec.requestId;
        publishDurably(turnLogs, { ...rec, requestId }, inFlight, (frame) => {
          const saved = frame as Record<string, unknown>;
          if (saved.type === 'delta' && typeof saved.text === 'string' && saved.text.length &&
              daemonCodeTrace.count(requestId, 'provider_pipeline_start')) {
            daemonCodeTrace.first(requestId, 'delta_committed');
          }
          sendRaw(frame);
          codingActivity.receive(frame);
        });
        durableQueue?.wake();
        return;
      }
    }
    const buffered = obj as Record<string, unknown>;
    if (buffered && typeof buffered.requestId === 'string' && ['ask', 'briefing', 'attention'].includes(String(buffered.kind))) {
      publishDurably(turnLogs, { ...buffered, type: 'done', requestId: buffered.requestId }, inFlight,
        (frame) => {
          const saved = frame as Record<string, unknown>;
          if (saved.type === 'error') sendRaw(frame);
          else sendRaw({ ...buffered, seq: saved.seq });
        });
      durableQueue?.wake();
      return;
    }
    sendRaw(obj);
  };

  // The phone's repo list — recomputed live so a freshly-cloned repo appears with no restart, and
  // each row carries its current branch (what an in-place turn commits onto, #121). Shared by the
  // `repos` request handler and the unsolicited pushRepos() refresh below.
  const listRepos = async (): Promise<RepoInfo[]> => {
    const allow = listAllowlist(config);
    const resolved = allow.flatMap((r) => resolveRepo(r.id, allow) ?? []);
    return Promise.all(
      resolved.map(async (r) => {
        // A detached HEAD reports the literal "HEAD" — not a branch, so send none.
        const [branch, htmlUrl] = await Promise.all([
          currentBranch(r.root).catch(() => ''),
          repoWebUrl(r.root).catch(() => undefined),
        ]);
        return {
          id: r.id,
          branch: branch && branch !== 'HEAD' ? branch : undefined,
          allowInPlace: config.allowInPlace,
          htmlUrl,
        };
      }),
    );
  };

  // Unsolicited repo refresh (#121 follow-up): the branch watcher fires this when the Mac's
  // checkout moves, so the phone's header updates without waiting for its next `repos` poll. A raw
  // push — no requestId, like the attention board (#320); a dropped one heals on the next poll.
  const pushRepos = async (): Promise<void> => {
    if (opts.admission?.accepting === false) return;
    const refresh = async () => { sendRaw({ kind: 'repos', repos: await listRepos() }); };
    if (opts.admission) await opts.admission.run(refresh);
    else await refresh();
  };

  const unsubscribeWorkspaces = opts.workspaces?.subscribe(() => {
    sendRaw({ kind: 'workspace-update', computerId: identity, snapshot: opts.workspaces!.snapshot() });
  });

  function scheduleReconnect(): void {
    if (!needsRedial({ stopped, readyState: socket?.readyState, reconnectPending: !!reconnectTimer })) return;
    const delay =
      Math.min(1000 * 2 ** attempt, MAX_BACKOFF_MS) +
      Math.floor(Math.random() * 500);
    telemetry.record('reconnect', `#${attempt + 1} in ${delay}ms`);
    attempt++;
    reconnectTimer = setTimeout(() => {
      reconnectTimer = null;
      if (!needsRedial({ stopped, readyState: socket?.readyState, reconnectPending: false })) return;
      // connect() can throw synchronously while the network is mid-switch (DNS/interface in
      // flux). Unguarded, that escapes the timer with no timer left to fire and nothing
      // rearms — the daemon is out of the room for good. Catch it and back off instead.
      try {
        connect();
      } catch (err) {
        log(
          `re-dial failed: ${err instanceof Error ? err.message : String(err)}`,
        );
        scheduleReconnect();
      }
    }, delay);
    reconnectTimer.unref?.();
  }

  const pendingRequests = new Set<Promise<void>>();
  const dispatch = (raw: string, overrides: Partial<DispatchDeps> = {}): Promise<void> => {
    if (stopped) return Promise.resolve();
    const pending = dispatchRequest(raw, {
      admission: opts.admission,
      harness,
      recordAcceptance: true,
      runtime: opts.providerHealth ? () => computerRuntime(opts) : undefined,
      controls: opts.controls,
      progressChecks: opts.progressChecks,
      models: opts.models,
      providerAccounts: opts.providerAccounts,
      accountUsage: opts.accountUsage,
      usage: opts.usage,
      commands: opts.commands,
      mcpStatus: opts.mcpStatus,
      askContext,
      briefingContext,
      send: turnSend,
      sendRaw,
      turnLogs,
      workspaces: opts.workspaces,
      workspaceIO: opts.workspaceIO,
      recallService: opts.recallService,
      signal,
      codeHandler: codeHandler ? (request, context) => {
        const title = opts.workspaces?.workerTitle(request.repoId, request.workerId);
        codingActivity.begin(request, title ?? (request.workerId ? `Worktree ${request.workerId.slice(0, 8)}` : 'Main'));
        // Every connected UI continues the daemon's canonical conversation,
        // including clients that have no cached provider session handle.
        return codeHandler(opts.workspaces
          ? { ...request, ...opts.workspaces.continuationFields(request) }
          : request, context);
      } : undefined,
        cloneHandler,
        cloneRepository,
      queue: executionLanes,
      inFlight,
      attention: opts.attention,
      logger: log,
      // Live allowlist (#78) + each row's live branch (#121); shared with pushRepos above.
      listRepos,
      listPrs: (repoId, mode) => resolvePrs(repoId, mode, config),
      getConfig,
      connectionHealth: opts.connectionHealth,
      speech: opts.speech,
      videos: opts.videos,
      attachments: opts.attachments,
      attachmentSessions: opts.attachmentSessions,
      askAttachments: opts.askAttachments,
      captures,
      automations: opts.automations,
      setConfig: setConfig
        ? (patch, restart) => {
            const result = setConfig(patch, restart);
            publishComputer();
            durableQueue?.wake();
            return result;
          }
        : undefined,
      requestRestart,
      telemetry,
      machine: config.machineName,
      incidentsDir: opts.incidentsDir,

      turnQueue: durableQueue,
      ...overrides,
    }).finally(() => { pendingRequests.delete(pending); });
    pendingRequests.add(pending);
    return pending;
  };
  durableQueue = new DurableTurnQueue({
    skipStoppedCode: opts.skipStoppedCode,
    codeOrigin: opts.codeOrigin,
    admission: opts.admission,
    dir: turnLogs.queueDirectory(),
    logs: turnLogs,
    lanes: executionLanes,
    sendRaw: (frame) => {
      sendRaw(frame);
      if ((frame as { waiting?: unknown }).waiting) codingActivity.receive(frame);
    },
    ready: (request) => {
      if (request.kind === 'code' && request.scheduledTaskId && config.scheduledWork === false) return false;
      if (!opts.models || !opts.providerHealth || !opts.onProviderHealth) return true;
      const runtime = computerRuntime(opts);
      if (opts.modelLoadouts && !request.resume && !request.provider) return true;
      try {
        const provider = request.kind === 'ask' && request.dayPlan ? runtime.defaults.code
          : request.resume ? decodeSession(request.resume).provider
            : request.provider ?? runtime.defaults[request.kind === 'ask' ? 'chat' : 'code'];
        const health = runtime.providers[provider];
        // On replacement, health starts unknown and discovery runs asynchronously.
        // Completed failures must reach the ordinary availability guard, not wait forever.
        return health.accountScoped === true || health.auth !== 'checking' && !(health.auth === 'unknown' && !health.checkedAt && !health.problem);
      } catch {
        return true; // Dispatch reports an invalid saved session with its normal receipt.
      }
    },
    offline: { reachable: opts.providerReachable ?? providerReachable },
    execute: (request, hold, backgroundWait) =>
      dispatch(JSON.stringify(request), {
        recordAcceptance: false,
        queue: undefined,
        hold,
        backgroundWait,
      }),
    settings: opts.turnSettings,
    steerLinkedReply: opts.steerLinkedReply,
    steer: opts.controls
      ? (targetId, prompt, images) => opts.controls!.steer(targetId, prompt, images)
      : undefined,
  });
  turnLogs.reconcile((id) => durableQueue!.owns(id));
  durableQueue.wake();
  const relayCodeController = observeController ? new RelayCodeController(identity, COMPUTER_PROTOCOL, opts.updateReadiness!.version, {
    admission: opts.admission!, workspaces: opts.workspaces!, logs: turnLogs, queue: durableQueue,
    authority: opts.verifiedCodeController?.authority,
    retainHolder: opts.verifiedCodeController?.retainHolder,
    async uploads(request) {
      const resolved = await resolveAttachments(request as HarnessRequest, { turnLogs, attachments: opts.attachments });
      return resolved && { ...resolved, async release() {
        if (resolved.bound.length && !turnLogs.runtime.command(request.id)) await opts.attachments!.unbind(resolved.bound, request.id);
      } };
    },
  }) : undefined;

  if (opts.speech) {
    // Never resume another account's queued commands after replacing credentials.
    const account = createHash('sha256')
      .update(`${config.apiUrl}\n${config.apiKey}`)
      .digest('hex');
    try {
      captures = new VoiceCaptureService({
        admission: opts.admission,
        directory:
          opts.capturesDir ?? join(CONFIG_DIR, 'voice-captures', account),
        logger: log,
        transcribe: (audio, signal) =>
          executionLanes.run('speech', () =>
            opts.speech!.transcribe(audio, signal),
          ),
        act: async (transcript, signal) => {
          let answer: string | undefined;
          let failure: string | undefined;
          await dispatch(
            JSON.stringify({
              id: uuidv7(),
              kind: 'ask',
              prompt: transcript,
              stream: false,
            }),
            {
              signal,
              recordAcceptance: false,
              // The Watch has no approval UI. Provider defaults deny requests that
              // require an interactive decision; the user's existing tool scope applies.
              controls: undefined,
              send: (frame) => {
                const result = frame as {
                  kind?: string;
                  type?: string;
                  text?: string;
                  message?: string;
                };
                if (result.kind === 'ask') answer = result.text;
                if (result.type === 'error') failure = result.message;
              },
            },
          );
          if (failure || answer === undefined)
            throw new Error('Voice action did not finish.');
          return answer;
        },
      });
      captures.wake();
    } catch {
      // Preserve the receipt ledger: disabling capture prevents replay while
      // leaving the computer's other features available.
      log(
        'Voice capture is disabled because its saved receipts could not be opened.',
      );
    }
  }

  const refreshProviderHealth = () => {
    if (stopped || opts.admission?.accepting === false) return;
    for (const provider of ['claude', 'codex'] as const) {
      const check = async () => { await opts.models?.(provider); };
      void (opts.admission ? opts.admission.run(check) : check())
        .catch(() => {}).finally(publishComputer);
    }
  };
  const unsubscribeResume = opts.admission?.onResume(refreshProviderHealth);

  function connect(): void {
    if (stopped) return;
    const ws = new WebSocket(url, {
      handshakeTimeout: opts.handshakeTimeoutMs ?? HANDSHAKE_TIMEOUT_MS,
      headers: { Authorization: `Bearer ${config.apiKey}`,
        ...(opts.installationProof ? { [DEVICE_INSTALLATION_PROOF_HEADER]: opts.installationProof } : {}) },
    });
    socket = ws;
    const attachmentPeers = new AttachmentPeers(identity);
    const readinessNonce = randomUUID();
    const readiness = opts.updateReadiness;
    let registrationTimer: ReturnType<typeof setTimeout> | undefined;
    let registrationTimedOut = false;
    let registered = false;
    readiness?.status?.('connecting');
    opts.updateReadiness?.changed(false);
    const heartbeat = createHeartbeat(ws);
    let heartbeatTimer: ReturnType<typeof setInterval> | null = null;

    ws.on('open', () => {
      durableQueue?.nudge();
      if (stopped || socket !== ws) { ws.terminate(); return; }
      relayCodeController?.opened();
      if (!readiness) attempt = 0;
      telemetry.record('open', url);
      if (readiness) {
        readiness.status?.('registering');
        registrationTimer = setTimeout(() => {
          if (stopped || socket !== ws || registered) return;
          registrationTimedOut = true;
          telemetry.record('error', 'registration timeout');
          log('Relay did not confirm computer registration within 20s. Retrying.');
          ws.terminate();
        }, 20_000);
        registrationTimer.unref();
      }
      publishComputer();
      codingActivity.publish();
      if (opts.updateReadiness) ws.send(JSON.stringify({
        type: 'daemon_update_probe', protocol: DAEMON_UPDATE_PROTOCOL,
        nonce: readinessNonce, version: opts.updateReadiness.version,
      }));
      refreshProviderHealth();
      // Watch our own liveness (#146): a half-open socket never fires 'close', so without
      // this ping loop a dropped network leaves the daemon falsely "connected" and offline
      // to the phone. A terminate() from the watchdog surfaces as 'close' → reconnect.
      heartbeat.markAlive();
      heartbeatTimer = setInterval(() => {
        if (ws.readyState === WebSocket.OPEN) heartbeat.tick();
      }, HEARTBEAT_MS);
      heartbeatTimer.unref?.();
    });
    ws.on('pong', () => {
      heartbeat.markAlive();
      if (socket === ws && !stopped) opts.updateReadiness?.observed?.();
    });
    ws.on('message', (data: Buffer | ArrayBuffer | Buffer[]) => {
      if (stopped || socket !== ws) return;
      heartbeat.markAlive();
      const raw = Array.isArray(data)
        ? Buffer.concat(data).toString()
        : data.toString();
      if (opts.updateReadiness && socket === ws && raw.length < 32_768) {
        try {
          const frame = JSON.parse(raw);
          if (frame?.type === RELAY_CODE_CONTROLLER_TYPE) {
            if (registered) relayCodeController?.accept(frame);
            return;
          }
          const ready = DaemonUpdateReadySchema.safeParse(frame);
          if (ready.success) {
            if (registered || registrationTimedOut || ready.data.nonce !== readinessNonce ||
                ready.data.version !== opts.updateReadiness.version) return;
            if (!ready.data.computerId) {
              // A pre-registration relay can echo probes even when hello failed.
              // Preserve the connection for existing work, without claiming readiness.
              clearTimeout(registrationTimer);
              opts.updateReadiness.status?.('compatibility');
              telemetry.record('error', 'relay lacks registered routing');
              log('Relay cannot confirm computer registration. Update the relay before setup.');
              return;
            }
            if (ready.data.computerId !== identity) return;
            registered = true;
            relayCodeController?.connected(readinessNonce);
            clearTimeout(registrationTimer);
            attempt = 0;
            opts.updateReadiness.status?.('ready');
            opts.updateReadiness.changed(true, { computerId: identity, features: computerRuntime(opts).features });
            log('Computer registered and routing verified.');
            return;
          }
        } catch { /* ordinary request */ }
      }
      // Only requests from the authenticated room can enter the human linked-steer path.
      void dispatch(raw, { attachmentPeers, steerLinkedReply: opts.steerLinkedReply }).catch((err) => {
        log(
          `dispatch error: ${err instanceof Error ? err.message : String(err)}`,
        );
      });
    });
    ws.on('close', (code: number, reason: Buffer) => {
      clearTimeout(registrationTimer);
      attachmentPeers.close();
      if (heartbeatTimer) {
        clearInterval(heartbeatTimer);
        heartbeatTimer = null;
      }
      if (stopped || socket !== ws) return;
      socket = null;
      if (code === 4400 || code === 4401 || code === 4403) relayCodeController?.revoke();
      else relayCodeController?.disconnect();
      opts.updateReadiness?.changed(false, undefined, code);
      readiness?.status?.(code === 4401 || code === 4403 ? 'authentication' :
        code === 4400 ? 'compatibility' : code === 1011 || registrationTimedOut ? 'registration_failed' : 'network');
      const why = reason?.length
        ? `${code} ${reason.toString()}`
        : String(code);
      telemetry.record('close', why);
      log(`socket closed: ${why}`);
      scheduleReconnect();
    });
    ws.on('error', (err: Error) => {
      if (stopped || socket !== ws) return;
      clearTimeout(registrationTimer);
      readiness?.status?.(/server response: (401|403)\b/i.test(err.message) ? 'authentication' : 'network');
      telemetry.record('error', err.message);
      log(`socket error: ${err.message}`);
      // 'close' USUALLY follows and drives reconnection — but a Wi-Fi switch produced an
      // error with an empty message and no close at all, and the daemon never re-dialed.
      // Arm it here too; scheduleReconnect is a no-op when an attempt is already pending,
      // so the ordinary error-then-close path still dials exactly once.
      socket = null;
      if (/server response: (401|403)\b/i.test(err.message)) relayCodeController?.revoke();
      else relayCodeController?.disconnect();
      opts.updateReadiness?.changed(false);
      ws.terminate();
      scheduleReconnect();
    });
  }

  // The sweep that makes "out of the room forever" unreachable, whatever the socket did.
  const redialWatchdog = setInterval(() => {
    if (
      !needsRedial({
        stopped,
        readyState: socket?.readyState,
        reconnectPending: !!reconnectTimer,
      })
    )
      return;
    log('watchdog: no live socket and nothing pending — re-dialing');
    scheduleReconnect(); // records its own 'reconnect' telemetry
  }, REDIAL_WATCHDOG_MS);
  redialWatchdog.unref?.();

  function stop(): void {
    if (stopped) return;
    stopped = true;
    relayCodeController?.revoke();
    opts.updateReadiness?.status?.('stopped');
    opts.updateReadiness?.changed(false);
    captures?.stop();
    durableQueue?.stop();
    for (const [id, controller] of inFlight) abortTurnForShutdown(turnLogs.runtime, id, controller);
    clearInterval(redialWatchdog);
    clearInterval(activityTimer);
    unsubscribeHealth?.();
    unsubscribeWorkspaces?.();
    unsubscribeResume?.();
    if (reconnectTimer) {
      clearTimeout(reconnectTimer);
      reconnectTimer = null;
    }
    socket?.close();
    socket = null;
  }

  if (signal) {
    if (signal.aborted) stopped = true;
    else signal.addEventListener('abort', stop, { once: true });
  }
  if (!stopped) connect();

  const gate = relayCodeController?.gate;
  const verifiedCodeAdmission = gate && {
    get fence() { return gate.fence; },
    holder: () => relayCodeController!.holder(),
    route: gate.route.bind(gate),
    act: (request: import('@lucidity/shared').HarnessRequest) =>
      answerControl(request, (raw, send) => dispatch(raw, { send }), turnSend),
  };
  return { stop, push: sendRaw, pushRepos, verifiedCodeAdmission, enqueueCode(request) {
    if (stopped) throw new Error('Lucidity is stopping. Reconnect before sending.');
    const parsed = HarnessRequestSchema.parse(request);
    if (parsed.kind !== 'code' || !(parsed.agentMessage || parsed.teamRequest || parsed.agentContinuationOf || parsed.scheduledTaskId) || parsed.senderKind !== 'agent')
      throw new Error('Expected an attributed Code agent message.');
    durableQueue!.enqueue(parsed);
  }, cancelQueued: id => durableQueue!.cancelUnstarted(id),
    stopActiveAgentTurn: (id, attribution) => !stopped && !signal?.aborted &&
      requestTurnStop(turnLogs.runtime, id, inFlight.get(id), attribution), async steerQueued(id, joining) {
    const activeId = durableQueue!.runningBeside(id);
    if (!activeId) return undefined;
    joining?.(activeId);
    await durableQueue!.control(id, 'steer', activeId);
    opts.workspaces?.recordQueuedSteering(activeId, id);
    return activeId;
  }, batchQueued: id => durableQueue!.requestBatch(id), waitingIn: scope => durableQueue!.waitingIn(scope), async drain() {
    while (pendingRequests.size) await Promise.allSettled(pendingRequests);
    await executionLanes.drain();
  } };
}
