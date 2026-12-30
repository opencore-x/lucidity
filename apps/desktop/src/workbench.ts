import { AccountRoutes, checkingAccountRoute, type AccountRouteReadMode, type ExclusiveAccount, type RouteTarget } from './exclusiveAccount.js';
import { messageReplyNotice, type MessageReplyAvailability } from './messageReplyAvailability.js';
import { HOST_WRITE_OUTPUT_TURNS, separateTurnBlocksDraft, separateTurnMessage, codeReceiptDecision, deliverFrozenCode, freezeCodeSend, freezeSameMacSend, unconfirmedCodeError, createCodeTurnTrace, isOrdinaryCodeTraceRequest, HarnessRequestSchema, AttachmentReadCommandSchema, AttachmentReadResultSchema, type AttachmentReadCommand, type AttachmentReadResult, type FileUploadCommand, type FileUploadReceipt, WORKTREE_UNAVAILABLE_CODE, DIRECT_SEND_LIMIT } from '@lucidity/shared';
import { isSameMacSend, isVerifiedWorktreeText, restoreFrozenCodeSend, verifiedCodeRoutes, type VerifiedCodeWriteProvider } from '@lucidity/shared/client-code-writes';
import { computerIssue } from './workbenchNotices.js';
import { confirmedOrder, movableOrder, sameOrder, validateMove } from './queueOrder.js';
import { settleLostReply } from './lostReply.js';
import { askAgain } from './askAgain.js';
import { CONTROL_UNAVAILABLE_MESSAGE } from './errorText.js';
import { uuidv7 } from 'uuidv7';
import { CONVERSATION_OCCURRENCE_SEARCH, ConversationSearchRequestSchema, ConversationSearchResultSchema, AccountUsageQuerySchema, AccountUsageResultSchema, DesktopNavigationSchema, parseAgentCommand, AutomationPlanInputSchema } from '@lucidity/shared';
import { createHash } from 'node:crypto';
import { computerAvailability, sessionProvider, sessionPreferences, CodeRequestSchema, ControlResponseSchema, WorkspaceModelPreferencesSchema, WorkspaceSnapshotSchema, WorkspaceIOCommandSchema, WORKSPACE_IO_READ_ACTIONS, ShellCommandSchema, ShellReceiptSchema, DOCTOR_SHELL_FEATURES, type DoctorRequest, type DoctorProgress,
  type HarnessRequestInput, type HarnessResponse, type WorkspaceCommand,
  type WorkspaceRun, type WorkspaceSnapshot as SavedWorkspace, type WorkerWorkspace, type WorkspaceIOOperation, type WorkspaceIOCommand, type ShellCommand } from '@lucidity/shared';
import { RoomRequestError, RoomRequestTimeoutError, type RoomClient, type RoomClientEvent, type RoomFrame } from '@lucidity/shared/room-client';
import { MemoryDeliveryStore, type DeliveryStore, type Delivery, type StoredDelivery, type ShellDelivery, isShellDelivery } from './deliveryStore.js';
import { compareConversationRuns, conversationView, createConversationProjector, insertConversationOverlays, mergeHistoryOrder, mergeRun, type ConversationRun } from './conversation.js';
import { OlderHistory } from './olderHistory.js';
import { ArchiveDoctor } from './archiveDoctor.js';
import { assignmentSource } from './agentHandoff.js';
import { RecoveryRead } from './recoveryRead.js';
import { ImageUploads } from './imageUploads.js';
import { AttachmentConnectionError } from './attachmentUpload.js';
import { ChatImageConnectionError } from './chatImageDownload.js';
import { DocumentUploads } from './documentUploads.js';
import { UploadedDocumentSchema, type UploadedDocument } from './documentTypes.js';
import { McpInventoryCache } from './mcpInventory.js';
import { ReadCache } from './readCache.js';
import type { AgentModelOption, AiUsage } from '@lucidity/shared';
import { automationJobRows } from './automations.js';
import type { ConnectionView, HostEvent, Snapshot, Workspace, Provider, Requests, SubscriptionUsage } from './protocol.js';
import type { SupervisedHostReads } from './supervisedHostReads.js';
import type { DesktopPairedLan } from './pairedLanDesktop.js';
import type { DesktopHostWrites, HostWriteLimits } from './hostWrites.js';
import { discoverOfflineWorkspaces } from './offlineDiscovery.js';

const desktopCodeTrace = createCodeTurnTrace('desktop', process.env.LUCIDITY_CODE_TURN_TRACE === '1');
const MAX_DELIVERY_CHECKS = 5;
const codeDigest = (body: string) => createHash('sha256').update(body).digest('hex');
const LEGACY_ACCOUNT_DELIVERY_ERROR = 'Check the required Codex account before sending. Your message is saved here.';
/** How long a repeatable read may stay silent before it is asked again. */
const ASK_AGAIN_MS = 1500;
/** How often output is read from this Mac while the relay is down. */
const FOLLOW = { fast: 200, quiet: 2000, unreachable: 5000 };
/** A control action may wait on the provider, so it gets longer to answer than a send. */
const ACT_DIRECT = { open: 200, answer: 5000 };
/** With the relay up, a direct attempt that is this slow is left to it. */
const QUICK_DIRECT = { open: 200, answer: 1000 };
const DIRECT_REFUSAL = 'Your computer did not accept this message, so it was not sent. It is saved here. Retry to send it.';
const CONVERSATION_CHANGED = 'This conversation changed before the message arrived. Open the current conversation to continue.';

function accountDeliveryError(account: ExclusiveAccount): string {
  const detail = account.state === 'conflict' ? 'This conversation cannot use the required account.'
    : account.state === 'signed-out' ? 'Sign in to the required Codex account.'
    : account.state === 'unverified' ? 'Verify the required Codex account before sending.'
    : 'This repository requires Codex. Review the saved message before sending.';
  return `${detail} Your message is saved here.`;
}
const MODEL_CATALOG_MAX_AGE = 60_000;
const USAGE_MAX_AGE = 30_000;
const USAGE_PROVIDERS = ['claude', 'codex'] as const;
interface UsageReading { data?: AiUsage; checkedAt?: number; loading?: boolean; failed?: boolean }

export interface WorkbenchConnection {
  readonly view: ConnectionView;
  readonly client?: RoomClient;
  readonly hostReads?: Pick<SupervisedHostReads, 'read'>;
  readonly pairedLan?: Pick<DesktopPairedLan, 'history'> & Partial<Pick<DesktopPairedLan, 'writes'>>;
  readonly hostWrites?: Pick<DesktopHostWrites, 'bind' | 'route' | 'covers' | 'holds' | 'keeps' | 'features'>;
  readonly verifiedCodeWrites?: VerifiedCodeWriteProvider;
  ensureCapability?(request: DoctorRequest): void;
  doctorProgress?(id: string): DoctorProgress | undefined;
  readLocal?(computerId: string, command: WorkspaceIOCommand): Promise<{ result: unknown } | undefined>;
  uploadLocalAttachment?(computerId: string, command: FileUploadCommand): Promise<FileUploadReceipt | undefined>;
  readLocalAttachment?(computerId: string, command: AttachmentReadCommand): Promise<AttachmentReadResult | undefined>;
  subscribe(listener: (event: RoomClientEvent) => void): () => void;
}
interface Conversation {
  /** Listed by the daemon on this Mac while offline. Read-only until the computer lists it. */
  local?: true;
  workspace: Workspace;
  /** The newest automation result this chat has been told about. */
  automationPost?: string;
  orchestration?: import('@lucidity/shared').WorkspaceOrchestration;
  changingMode?: boolean;
  runs: Map<string, ConversationRun>;
  historyOrder?: readonly string[];
  appliedHistory?: WeakSet<WorkspaceRun>;
  legacy: SavedWorkspace['legacyMessages'];
  revision?: string;
  resume?: string;
  providerChoice?: Provider;
  preferencesRevision?: number;
  loading?: Promise<void>;
  loadingGeneration?: number;
  historyGeneration?: number;
  /** A saved conversation has been received, independently of refresh freshness. */
  loaded: boolean;
  shell?: ShellCommand[];
  shellLoading?: Promise<void>;
  shellReadAt?: number;
  project?: ReturnType<typeof createConversationProjector>;
  pendingSteering?: { targetId: string; instruction: NonNullable<ConversationRun['steering']>[number]; confirming?: boolean };
}
interface Receipt { resolve(): void; reject(error: Error): void; timer: ReturnType<typeof setTimeout> }
type Repo = Extract<HarnessResponse, { kind: 'repos' }>['repos'][number];

/** Only translates UI operations. Worktrees, provider sessions, approvals and
 * executable queues belong to the paired daemon, including while this is closed. */
export class RemoteWorkbench {
  private identity?: string;
  private navigationGeneration = -1;
  private accountRoutes = new AccountRoutes();
  private routeFailures = 0;
  private routeTimer?: ReturnType<typeof setTimeout>;
  private routeRetryTimer?: ReturnType<typeof setTimeout>;
  private routeRetryDue = false;
  private routeRead?: Promise<void>;
  private routeAbort?: AbortController;
  /** The read of conversations someone is waiting on, ahead of the full one. */
  private urgentRead?: AbortController;
  private urgentTimer?: ReturnType<typeof setTimeout>;
  private urgentFailures = 0;
  /** Messages waiting on this device's own checks, so they can go as soon as those pass. */
  private held = new Set<string>();
  private controlled = false;
  /** What the computer last said it supports, for messages saved while it is away. */
  private knownFeatures?: string[];
  private documentUploads = new DocumentUploads(() => this.attachmentIdentity,
    command => this.uploadAttachment(command));
  private imageUploads = new ImageUploads(() => this.attachmentIdentity,
    command => this.uploadAttachment(command));
  // Keep outbox work separate from an interactive composer upload that can claim attention.
  private savedImageUploads = new ImageUploads(() => this.attachmentIdentity,
    command => this.uploadAttachment(command, true));
  private foregroundImageSaves = new WeakMap<Delivery, number>();
  private async uploadAttachment(command: FileUploadCommand, retainControl?: true): Promise<FileUploadReceipt> {
    const identity = this.attachmentIdentity, epoch = this.epoch;
    const assertIdentity = () => {
      if (!identity || epoch !== this.epoch || this.attachmentIdentity !== identity ||
          (retainControl && !this.matchesDeliveryIdentity(identity, true)))
        throw new Error('The account or computer changed. Your message was not sent. Attach the file again on the current computer.');
    };
    const assertAvailable = () => {
      assertIdentity();
      if (!this.online) throw new AttachmentConnectionError();
      if (retainControl && !this.controlsQueuedDelivery) throw new AttachmentConnectionError();
      if (!this.ready) throw new Error('Wait for your computer to finish updating, then try Send again.');
      if (this.connection.view.presence?.readOnly !== false)
        throw new Error('Use your computer on this device, then try Send again. Your message was not sent.');
    };
    assertAvailable();
    const presence = this.connection.view.presence;
    const computerId = presence?.computer?.id;
    try {
      if (!retainControl && computerId && presence?.runtime?.features.includes('chat-attachments')) {
        const local = await this.connection.uploadLocalAttachment?.(computerId, command);
        assertIdentity();
        if (local) return local;
        assertAvailable();
      }
      const response = await this.request({ id: uuidv7(), kind: 'file-upload', command }, undefined, retainControl);
      assertIdentity();
      if (response.kind !== 'file-upload') throw new Error('Unexpected attachment upload response.');
      return response.receipt;
    } catch (error) {
      assertIdentity();
      if (!this.online || error instanceof RoomRequestTimeoutError ||
        (retainControl && error instanceof RoomRequestError && error.code === 'interaction_changed') ||
        (error instanceof Error && ['Connection interrupted.', 'Connection timed out.'].includes(error.message)))
        throw new AttachmentConnectionError(error, error instanceof RoomRequestTimeoutError && this.online);
      throw error;
    }
  }
  private epoch = 0;
  private attachmentReconnect = 0;
  private mcp = new McpInventoryCache(() => this.publish());
  private usageReadings = new Map<Provider, UsageReading>();
  private modelCatalogs = new ReadCache<AgentModelOption[]>();
  private revision = 0;
  private online = false;
  private ready = false;
  private closed = false;
  private activeId?: string;
  /** Role creation selects the worktree after its ready state and assigned role are confirmed. */
  private creatingWorker?: { workerId: string; from?: string; observe?: (snapshot: SavedWorkspace) => void };
  /** Sidebar creations whose reply never arrived, by repository, role, parent and parent revision.
   *  Repeating one reuses its ID, so it cannot land twice. Cleared with the account or computer. */
  private uncertainRoles = new Map<string, string>();
  private entries = new Map<string, Conversation>();
  private runOwners = new Map<string, Conversation>();
  private receipts = new Map<string, Receipt>();
  private stops = new Map<string, { entry: Conversation; promise: Promise<void>; finish(error?: Error): void }>();
  private deliveries = new Map<string, StoredDelivery>();
  private savingDeliveries = new Set<string>();
  private deliveryBusy = new Set<string>();
  private deliveryTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private deliveryChecks = new Map<string, number>();
  /** Messages written on this device that have not been dispatched yet. */
  private firstSends = new Set<string>();
  /** Messages a direct attempt could not settle while the relay was up. */
  private relayOnly = new Set<string>();
  private deliveriesLoaded?: string;
  private readonly deliveryStore: DeliveryStore;
  private readonly codeTrace: typeof desktopCodeTrace;
  private queueControls = new Set<Conversation>();
  private historyRecovery = new Map<Conversation, RecoveryRead>();
  private queueRecovery = new Map<Conversation, { read: RecoveryRead; cancel(): void }>();
  private sending = new Set<Conversation>();
  private archiving = new Set<Conversation>();
  private archiveAttempts = new Map<Conversation, { confirmed: boolean; doctor?: ArchiveDoctor }>();
  private watches = new Set<string>();
  private refreshes = new Map<string, ReturnType<typeof setTimeout>>();
  private listRevision = -1;
  private listing?: Promise<void>;
  private discovering = false;
  private listRetry?: ReturnType<typeof setTimeout>;
  private listFailures = 0;
  private workspaceRestoreGeneration?: number;
  private historyGeneration = 0;
  private olderHistory = new OlderHistory();
  private searchRead?: { token: string; controller: AbortController; current: () => boolean };
  private latestHistoryReads = new AbortController();
  private historyPreloadQueue: Conversation[] = [];
  private historyPreloads = new Set<Conversation>();
  private repos: Repo[] = [];
  private config?: Extract<HarnessResponse, { kind: 'config' }>['config'];
  private unsubscribe: () => void;
  private poll: ReturnType<typeof setInterval>;
  private shellPoll: ReturnType<typeof setInterval>;
  private painting?: ReturnType<typeof setTimeout>;
  private pushedAt = -Infinity;
  constructor(private readonly connection: WorkbenchConnection, private readonly emit: (event: HostEvent) => void,
    visible: () => boolean = () => true,
    private readonly deliveryOptions: { store?: DeliveryStore; retryMs?: number; askAgainMs?: number; trace?: typeof desktopCodeTrace } = {}) {
    this.codeTrace = deliveryOptions.trace ?? desktopCodeTrace;
    this.deliveryStore = deliveryOptions.store ?? new MemoryDeliveryStore();
    this.unsubscribe = connection.subscribe((event) => this.receive(event));
    connection.hostWrites?.bind(() => [...this.entries.values()].flatMap(entry =>
      this.takesSameMac(entry) ? [this.sameMacTarget(entry)!] : []), () => {
      if (this.closed) return;
      // Saved offers changed, which decides what can be sent while the relay is away.
      if (!this.ready) for (const delivery of this.deliveries.values()) this.scheduleDelivery(delivery, 0);
      this.publish();
      this.followHere();
    });
    connection.pairedLan?.writes?.bind(() => [...this.entries.values()].flatMap(entry => {
      const target = this.wifiTarget(entry);
      return target && this.takesSameMac(entry) ? [target] : [];
    }));
    this.poll = setInterval(() => {
      if (!visible() || !this.online || !this.ready || !this.activeId) return;
      void this.refreshAccounts('poll');
      const entry = this.entry(this.activeId);
      if ([...entry.runs.values()].some(run => !run.terminated)) this.background(this.refreshHistory(entry), entry);
    }, 60_000);
    this.poll.unref?.();
    this.shellPoll = setInterval(() => {
      if (!visible() || !this.online || !this.ready || !this.activeId || !this.shellAvailable) return;
      const entry = this.entry(this.activeId);
      if (!entry.loaded || entry.workspace.preparing || this.archiving.has(entry) || entry.shellLoading || this.sending.has(entry)) return;
      const running = entry.shell?.some(command => ['running', 'stopping'].includes(command.state));
      if (Date.now() - (entry.shellReadAt ?? 0) >= (running ? 450 : 5000))
        this.background(this.readShell(entry).catch(error => {
          // The poll already retries this read; a missed reply needs no user action.
          if (!(error instanceof RoomRequestTimeoutError) || !error.readOnly) throw error;
        }), entry);
    }, 500);
    this.shellPoll.unref?.();
  }
  close(): void {
    this.documentUploads.clear();
    this.closed = true;
    clearTimeout(this.listRetry);
    clearTimeout(this.followTimer);
    this.latestHistoryReads.abort();
    this.searchRead?.controller.abort();
    this.olderHistory.clear();
    clearTimeout(this.routeTimer);
    this.clearRouteRetry();
    this.stopRouteReads();
    this.accountRoutes.disconnect();
    this.clearRecovery();
    this.historyPreloadQueue = [];
    this.mcp.clear();
    this.usageReadings.clear();
    this.modelCatalogs.clear();
    for (const attempt of this.archiveAttempts.values()) attempt.doctor?.close();
    this.archiveAttempts.clear(); this.archiving.clear();
    for (const timer of this.deliveryTimers.values()) clearTimeout(timer);
    this.deliveryTimers.clear();
    for (const stop of this.stops.values()) stop.finish(new Error('The editor closed before Stop was confirmed.'));
    clearInterval(this.poll); clearInterval(this.shellPoll); clearTimeout(this.painting); this.unsubscribe();
    for (const timer of this.refreshes.values()) clearTimeout(timer);
    for (const id of this.receipts.keys()) this.finishReceipt(id, new Error('The editor closed. Check saved history before sending again.'));
  }
  get attachmentIdentity(): string | undefined {
    const view = this.connection.view;
    if (this.closed || view.auth !== 'signed-in' || !this.identity || !view.account) return;
    const [accountId, computerId] = JSON.parse(this.identity) as string[];
    return accountId === view.account.id && (!view.presence?.computer || view.presence.computer.id === computerId) ? this.identity : undefined;
  }
  get attachmentAccessEpoch(): number { return this.epoch; }
  get activeAttachmentWorkspace(): string | undefined { return this.activeId; }
  assertChatAttachmentOwner(workspaceId: unknown, requestId: string) {
    const { runs } = this.entry(workspaceId);
    if (!runs.has(requestId) && ![...runs.values()].some(run => run.steering?.some(item => item.id === requestId)))
      throw new Error('Open the attachment from its original conversation.');
  }
  chatAttachment(workspaceId: string, requestId: string, attachmentId: string) {
    this.assertChatAttachmentOwner(workspaceId, requestId);
    const attachment = this.project(this.entry(workspaceId)).messages
      .filter(message => message.attachmentRequestId === requestId)
      .flatMap(message => message.attachments ?? [])
      .find(item => item.id === attachmentId);
    if (!attachment) throw new Error('Open the attachment from its original message.');
    return attachment;
  }
  legacyMessageImage(workspaceId: string, requestId: string, index: number, steeringId?: string) {
    return this.project(this.entry(workspaceId)).messages.flatMap(message => message.images ?? [])
      .find(image => image.requestId === requestId && image.index === index && image.steeringId === steeringId);
  }
  private canChangeOrchestration(entry: Conversation, view = this.project(entry), hasDelivery = this.hasDelivery(entry)) {
    return !!entry.orchestration && this.ready && this.online &&
      this.connection.view.presence?.readOnly === false && !!entry.workspace.writable && entry.loaded &&
      !entry.changingMode && !this.sending.has(entry) && !this.archiving.has(entry) &&
      !hasDelivery && !view.activeId && !view.queue.length;
  }
  private activeAssignment(entry: Conversation, activeId?: string) {
    const role = entry.orchestration;
    if (!activeId || role?.mode !== 'direct' || !role.workerId) return;
    const run = entry.runs.get(activeId);
    const source = run && assignmentSource(run, role.repoId, role.workerId);
    if (!source) return;
    const id = this.workspaceId(source.repoId, source.workerId);
    const parent = this.entries.get(id);
    if (parent?.orchestration?.mode !== 'orchestrator' || parent.orchestration.pending ||
        parent.workspace.preparing || parent.workspace.preparationError || this.archiving.has(parent)) return;
    const revision = source.workerId ? '0' : parent.revision;
    if (revision !== undefined && source.revision !== undefined && revision !== source.revision) return;
    return id;
  }
  get snapshot(): Snapshot {
    const approvals: Snapshot['approvals'] = [];
    const connection = this.connection.view;
    const control = this.online && connection.presence?.readOnly === false;
    const workspaces = [...this.entries.values()].map((entry) => {
      const view = this.project(entry);
      const { hiddenMessageIds, ...presentation } = view;
      const messages = hiddenMessageIds.size ? view.messages.filter(message => !hiddenMessageIds.has(message.id) || message.delivery) : view.messages;
      if (!entry.local || this.coveredHere(entry)) approvals.push(...view.approvals);
      const account = this.exclusive(entry);
      const canQueue = this.canQueue(entry, view);
      const directSend: Workspace['directSend'] = !this.ready && (entry.local || canQueue)
        ? this.connection.hostWrites && this.coveredHere(entry) ? 'same-host'
          : !entry.local && this.connection.pairedLan?.writes && this.coveredByWifi(entry) ? 'lan' : undefined
        : undefined;
      const allowed = !account || account.state === 'ready';
      const provider = this.selectedProvider(entry);
      const archiveDoctor = this.archiveAttempts.get(entry)?.doctor;
      const failedMessage = view.messages.some(message => message.role === 'user' && message.delivery?.retryable);
      const failedFollowUp = view.queue.some(prompt => prompt.delivery?.retryable);
      const hasDelivery = this.hasDelivery(entry);
      const queuedForReconnect = [...this.deliveries.values()].find((item): item is Delivery => !isShellDelivery(item) &&
        item.workspaceId === entry.workspace.id && (item.waitForReconnect || item.retainControl || this.guardsSavedUpload(item)) && !item.error &&
        !this.savingDeliveries.has(item.request.id) &&
        (item.unsent || !this.controlsQueuedDelivery || checkingAccountRoute(account)));
      const reconnectNotice = queuedForReconnect
        ? this.ready && (this.connection.client?.supportsRetainedControl === false || this.waitsForUploadGuard(queuedForReconnect))
          ? 'Queued on this device · waiting for a connection update'
          : this.ready && allowed && !this.controlsQueuedDelivery
            ? 'Queued on this device · use this device to send'
            : 'Queued on this device · waiting to reconnect'
        : this.ready && account?.state === 'unavailable' ? 'Retrying connection to your computer…' : undefined;
      const role = entry.orchestration;
      return { ...entry.workspace, ...presentation, messages, provider, exclusiveAccount: this.recheckingOrdinary(entry, account) ? undefined : account,
        exclusiveAccountDisplay: this.accountRoutes.displayWhileChecking(this.routeTarget(entry), this.ready),
        ...this.composerModel(entry, provider),
        ...(account?.id && entry.workspace.provider !== provider ? { model: '', effort: 'auto' } : {}),
        orchestrationMode: role?.mode, orchestrationPending: role?.pending,
        orchestratorWorkspaceId: role?.mode === 'worker' ? this.workspaceId(role.repoId, role.parentWorkerId) : undefined,
        assignedByWorkspaceId: this.activeAssignment(entry, view.activeId),
        canChangeOrchestration: this.canChangeOrchestration(entry, view, hasDelivery),
        canCreateRoles: this.connection.view.presence?.runtime?.features.includes('worktree-roles') ?? false,
        completedTurnId: hasDelivery || this.sending.has(entry) ? undefined : view.completedTurnId,
        mcpScope: this.mcpKey(entry), mcp: this.mcp.get(this.mcpKey(entry)),
        conversationRevision: entry.revision,
        ...this.olderHistory.state(entry.workspace.id, entry.historyOrder ?? [], messages),
        queue: view.queue.map(prompt => ({ ...prompt, pending: this.receipts.has(prompt.id) || this.deliveries.has(prompt.id) })),
        queueChecking: this.queueRecovery.has(entry),
        routeWait: !this.ready || !checkingAccountRoute(account) ? undefined
          : account?.state === 'repository-unknown' ? 'repository' as const : 'connection' as const,
        canReorderQueue: allowed && this.canReorderQueue(entry, view),
        toolsAvailable: !entry.workspace.preparing && !this.archiving.has(entry) && (this.connection.view.presence?.runtime?.features.includes('workspace-io') ?? false),
        messageReplyAvailability: this.messageReplyAvailability,
        imagePreviewsAvailable: this.connection.view.presence?.runtime?.features.includes('image-preview') ?? false,
        shellCommandsAvailable: !entry.local,
        canStopShell: this.ready && control,
        queueStatusAvailable: this.connection.view.presence?.runtime?.features.includes('queue-status') ?? false,
        sessions: entry.resume ? { [sessionProvider(entry.resume) ?? provider]: entry.resume } : {},
        writable: control && entry.workspace.writable && !this.archiving.has(entry),
        canSend: allowed && this.ready && control && entry.workspace.writable && !this.archiving.has(entry) && entry.loaded && !entry.changingMode && !this.sending.has(entry) && !this.sendBlocked(entry),
        canQueue,
        ...(canQueue && directSend ? { directSend } : {}),
        canArchive: this.ready && control && entry.workspace.isolated && !this.archiving.has(entry) && !hasDelivery,
        hasActiveTurn: !!view.activeId,
        activeTurnId: view.activeId,
        stopping: !!view.activeId && this.stops.has(view.activeId),
        canStopHere: this.actsHere(entry),
        canPauseQueue: !!(((this.ready && control) || this.actsHere(entry)) && this.changeable(entry) && !this.archiving.has(entry) &&
          this.features?.includes('queue-pause')),
        canBatch: !!(((this.ready && control) || this.actsHere(entry)) && this.changeable(entry) && !this.archiving.has(entry) &&
          this.features?.includes('queue-batch')),
        canEditQueued: !!(this.ready && control && entry.workspace.writable &&
          connection.presence?.runtime?.features.includes('queue-draft')),
        canSteerQueued: !!(allowed && ((this.ready && control) || this.actsHere(entry)) && this.changeable(entry) && this.steeringAvailable &&
          view.activeId && !view.queueSteeringBlocked && !view.queueBlocked && !view.reviewRequestId),
        queueSteeringBlocked: view.queueSteeringBlocked,
        composerNotice: reconnectNotice ?? (entry.local && !this.ready
          ? directSend === 'same-host'
            ? 'Offline. Messages go straight to this Mac.'
            : 'Offline. Reading from this Mac. A draft waits here until you reconnect.'
          : canQueue && !this.ready
          ? directSend === 'same-host'
            ? 'Relay unreachable. Messages go straight to this Mac.'
            : directSend === 'lan'
            ? 'Relay unreachable. Messages go to your computer over Wi-Fi.'
            : 'Your computer is away. Messages send when it is back.'
          : !this.online
          ? connection.connected && connection.presence?.daemonConnected === false ? 'Your computer is offline.' : 'Reconnecting to your computer…'
          : !this.ready ? connection.message ?? 'Checking computer compatibility…'
          : archiveDoctor ? archiveDoctor.phase === 'checking'
            ? 'Doctor is checking the archive…' : 'Archive confirmation pending.'
          : this.archiving.has(entry) ? 'Archiving worktree…'
          : entry.workspace.lifecycle?.state === 'running' ? entry.workspace.lifecycle.message
          : entry.workspace.preparing ? 'Preparing worktree…'
          : entry.workspace.preparationError ? `Worktree setup failed: ${entry.workspace.preparationError}`
          : !control ? 'Waiting for the computer connection…'
          : !entry.workspace.writable ? 'This checkout is unavailable for changes.'
          : !entry.loaded ? 'Loading saved conversation…'
          : view.activeId && this.stops.has(view.activeId) ? 'Stopping…'
          : this.sending.has(entry) ? 'Sending…'
          : failedFollowUp ? 'Retry or remove the saved message in the queue.'
          : failedMessage ? 'Retry or remove the saved message above.' : undefined),
        historyLoading: (!!entry.loading || this.historyRecovery.has(entry)) && !entry.loaded };
    });
    return { version: 1, revision: this.revision, workReady: this.ready, attachmentReconnect: this.attachmentReconnect,
      restoringWorkspaces: this.workspaceRestoreGeneration !== undefined, desktopNavigation: this.desktopNavigationScope,
      ...(!this.online && !workspaces.length && this.localRefusedFor && this.localRefusedFor === connection.account?.id
        ? { localAccessRefused: true } : {}),
      usage: this.subscriptionUsage, activeId: this.activeId, workspaces, approvals,
      ...(this.config?.batchInstructions ? { batchInstructions: this.config.batchInstructions } : {}) };
  }

  private get desktopNavigationScope(): Snapshot['desktopNavigation'] {
    const { account, presence } = this.connection.view;
    if (!this.ready || this.navigationGeneration !== this.historyGeneration ||
        !account || !presence?.computer || !presence.runtime?.features.includes('desktop-navigation')) return;
    if (this.identity !== JSON.stringify([account.id, presence.computer.id])) return;
    return { accountId: account.id, computerId: presence.computer.id, connection: this.attachmentReconnect };
  }
  /** Turns sent straight to this Mac whose output may still be to come. */
  private directTurns = new Map<string, Conversation>();
  private followTimer?: ReturnType<typeof setTimeout>;
  private followingNow = false;
  private followDelay = FOLLOW.fast;
  /** Unfinished turns whose output only the agent on this Mac can give right now. */
  private unfinishedHere(): Map<Conversation, string[]> {
    const found = new Map<Conversation, Set<string>>();
    const add = (entry: Conversation, id: string) => {
      const pending = this.deliveries.get(id);
      if (!this.sameMacTarget(entry) || (pending && !isShellDelivery(pending) && pending.frozen)) return;
      found.set(entry, (found.get(entry) ?? new Set()).add(id));
    };
    for (const [id, entry] of this.directTurns) {
      if (this.entries.get(entry.workspace.id) !== entry || entry.runs.get(id)?.terminated) this.directTurns.delete(id);
      else add(entry, id);
    }
    const active = this.activeId ? this.entries.get(this.activeId) : undefined;
    if (active) for (const run of active.runs.values()) if (!run.terminated) add(active, run.requestId);
    return new Map([...found].map(([entry, ids]) => [entry, [...ids].slice(0, HOST_WRITE_OUTPUT_TURNS)]));
  }
  /** Reads output from the paired computer while the relay cannot deliver it. Nothing is
   * scheduled unless a turn is unfinished, so an idle window costs nothing. */
  private followHere(): void {
    if (this.followTimer || this.followingNow || this.closed || this.ready ||
        !(this.connection.hostWrites || this.connection.pairedLan?.writes) || !this.unfinishedHere().size) return;
    this.followTimer = setTimeout(() => {
      this.followTimer = undefined;
      this.followingNow = true;
      void this.followOnce().finally(() => { this.followingNow = false; this.followHere(); });
    }, this.followDelay);
  }
  private async followOnce(): Promise<void> {
    let received = false, reached = true;
    for (const [entry, ids] of this.unfinishedHere()) {
      const current = () => !this.closed && !this.ready && this.entries.get(entry.workspace.id) === entry;
      const route = await this.connection.hostWrites?.route(this.sameMacTarget(entry)!, QUICK_DIRECT).catch(() => undefined);
      if (!current()) continue;
      if (!route && this.coveredByWifi(entry)) {
        // Wi-Fi reads no output, so the conversation is read again, at the slow pace.
        await this.offlineHistory(entry).catch(() => {});
        reached = false;
        continue;
      }
      const frames = await route?.output(ids.map(id => {
        const run = entry.runs.get(id);
        return { id, after: run ? this.contiguousSeq(run) : 0 };
      })).catch(() => undefined);
      if (!current()) continue;
      if (!frames) { reached = false; continue; }
      for (const frame of frames) {
        if (!ids.includes(frame.requestId)) continue;
        this.runOwners.set(frame.requestId, entry);
        this.frame(frame as RoomFrame);
        received = true;
      }
    }
    this.followDelay = received ? FOLLOW.fast : Math.min(this.followDelay * 2, reached ? FOLLOW.quiet : FOLLOW.unreachable);
  }
  /** Auth publishes separately from room presence, including successful sign-out. */
  reconcile(): void {
    const view = this.connection.view;
    const identity = view.auth === 'signed-in' && !view.signInRequired && view.account && view.presence?.computer
      ? JSON.stringify([view.account.id, view.presence.computer.id]) : undefined;
    const changedComputer = identity !== undefined && identity !== this.identity;
    const previousAccount = this.identity && (JSON.parse(this.identity) as string[])[0];
    if (view.auth !== 'signed-in' || view.signInRequired || (previousAccount && previousAccount !== view.account?.id) ||
      changedComputer) {
      this.clearRecovery();
      for (const attempt of this.archiveAttempts.values()) attempt.doctor?.close();
      this.archiveAttempts.clear(); this.archiving.clear();
      for (const timer of this.deliveryTimers.values()) clearTimeout(timer);
      this.deliveryTimers.clear(); this.deliveryChecks.clear(); this.firstSends.clear(); this.deliveries.clear(); this.deliveriesLoaded = undefined;
      for (const stop of this.stops.values()) stop.finish(new Error('The signed-in account or paired computer changed.'));
      this.stopRouteReads(); this.held.clear();
      this.accountRoutes.disconnect();
      this.accountRoutes = new AccountRoutes();
      this.epoch++; this.identity = identity; this.knownFeatures = undefined; this.documentUploads.clear(); this.olderHistory.clear(); this.entries.clear(); this.runOwners.clear(); this.directTurns.clear();
      this.navigationGeneration = -1;
      this.historyPreloadQueue = [];
      this.mcp.clear();
      this.usageReadings.clear();
      this.modelCatalogs.clear();
      this.activeId = undefined; this.creatingWorker = undefined; this.uncertainRoles.clear(); this.config = undefined; this.repos = []; this.listRevision = -1; this.listing = undefined;
      clearTimeout(this.listRetry); this.listFailures = 0;
      for (const id of this.watches) this.connection.client?.unwatchTurn(id);
      this.watches.clear();
      for (const id of this.receipts.keys()) this.finishReceipt(id, new Error('The signed-in account or paired computer changed.'));
    }
    const online = !!identity && view.connected && !!view.presence?.daemonConnected;
    const ready = online && view.workReady !== false;
    const cameOnline = ready && !this.ready;
    const restoreWorkspaces = ready && (cameOnline || changedComputer);
    // The relay socket can stay open while the old runtime's replies are lost.
    if (!ready || changedComputer) this.latestHistoryReads.abort();
    if (ready && this.latestHistoryReads.signal.aborted) this.latestHistoryReads = new AbortController();
    if (restoreWorkspaces) this.workspaceRestoreGeneration = this.historyGeneration;
    if (cameOnline) this.attachmentReconnect++;
    if (ready !== this.ready) {
      this.mcp.clear();
      this.modelCatalogs.clear();
    }
    if (!ready || view.presence?.readOnly !== false) {
      for (const stop of this.stops.values()) {
        if (!ready && this.coveredHere(stop.entry)) continue;
        stop.finish(new Error('Stop could not be confirmed. Reconnect and take control before trying again.'));
      }
    }
    if (cameOnline) this.routeFailures = 0;
    if (!ready) {
      this.stopRouteReads();
      // A disconnect expires freshness, not the transcript already on screen.
      this.historyGeneration++;
      this.historyPreloadQueue = [];
      this.workspaceRestoreGeneration = undefined;
    }
    this.ready = ready;
    this.online = online;
    for (const provider of USAGE_PROVIDERS) {
      const reading = this.usageReadings.get(provider);
      if (view.presence?.runtime?.providers[provider].auth === 'login_required') this.usageReadings.delete(provider);
      else if (reading && (!this.usageAvailability.canSend || view.presence?.runtime?.providers[provider].auth !== 'authenticated'))
        this.usageReadings.set(provider, { data: reading.data });
    }
    const hadAccounts = this.knownFeatures?.includes('provider-accounts');
    if (ready && view.presence?.runtime) this.knownFeatures = view.presence.runtime.features;
    if (!ready || (hadAccounts && !this.knownFeatures?.includes('provider-accounts')))
      this.accountRoutes.disconnect(ready);
    else if (restoreWorkspaces || !hadAccounts)
      void this.refreshAccounts(hadAccounts && !changedComputer ? 'reconnect' : 'reset');
    const regained = ready && view.presence?.readOnly === false && !this.controlled;
    this.controlled = ready && view.presence?.readOnly === false;
    for (const delivery of this.deliveries.values()) this.scheduleDelivery(delivery,
      !isShellDelivery(delivery) && (cameOnline ||
        (((delivery.waitForReconnect || delivery.retainControl || this.guardsSavedUpload(delivery)) ? this.controlsQueuedDelivery : regained) &&
          this.held.delete(delivery.request.id))) ? 0 : undefined);
    this.publish();
    this.followHere();
    if (cameOnline) {
      for (const read of this.historyRecovery.values()) read.resume();
      for (const check of this.queueRecovery.values()) check.read.resume();
      for (const attempt of this.archiveAttempts.values()) attempt.doctor?.resume();
    }
    if (restoreWorkspaces) {
      // A pre-disconnect refresh cannot establish that the reconnected history is current.
      const previous = this.listing, generation = this.historyGeneration, epoch = this.epoch;
      const refresh = async () => {
        if (this.ready && generation === this.historyGeneration && epoch === this.epoch) await this.refresh();
      };
      this.background(previous ? previous.catch(() => {}).then(refresh) : refresh());
    } else if (ready && this.unlisted && !this.listing) this.background(this.refresh());
    else if (!online && view.auth === 'signed-in' && !view.signInRequired && this.unlisted) this.background(this.discoverOffline());
  }
  /** The account whose offline list this Mac last refused. */
  private localRefusedFor?: string;
  /** Nothing has come from the computer's own list yet. */
  private get unlisted(): boolean { return [...this.entries.values()].every(entry => entry.local); }
  /** With nothing listed and no computer connection, open what the daemon on this Mac offers. */
  private async discoverOffline(): Promise<void> {
    const reader = this.connection.hostReads;
    const account = this.connection.view.account?.id;
    if (!reader || !account || this.discovering || this.closed) return;
    this.discovering = true;
    const epoch = this.epoch;
    try {
      const signal = AbortSignal.timeout(10_000);
      const result = await discoverOfflineWorkspaces(reader, signal);
      if (this.closed || this.online || epoch !== this.epoch || account !== this.connection.view.account?.id ||
          !this.unlisted || result.status === 'unavailable') return;
      // A listing that timed out is not a refusal.
      this.localRefusedFor = result.status === 'denied' && !signal.aborted ? account : undefined;
      if (result.status === 'denied') return this.forgetLocal();
      const identity = JSON.stringify([account, result.computerId]);
      if (this.identity && this.identity !== identity) return;
      this.identity = identity;
      const listed = new Set<string>();
      for (const { repoId, workerId, label, revision } of result.workspaces) {
        const id = this.workspaceId(repoId, workerId); listed.add(id);
        const old = this.entries.get(id);
        if (old && (workerId || old.revision === revision)) { old.workspace.name = label; continue; }
        this.entries.set(id, { local: true, runs: new Map(), legacy: [], loaded: false, ...(workerId ? {} : { revision }),
          workspace: { id, repoId, workerId, name: label, path: '', repoPath: repoId, mode: workerId ? 'worktree' : 'in-place',
            branch: '', baseBranch: '', baseSha: '', isolated: !!workerId, provider: 'claude', permissionMode: 'auto',
            model: '', runCommand: '', sessions: {}, messages: [], queue: [], queuePaused: false, status: 'idle',
            opened: true, writable: false } });
      }
      for (const id of this.entries.keys()) if (!listed.has(id)) this.entries.delete(id);
      if (!this.activeId || !listed.has(this.activeId)) this.activeId = listed.values().next().value;
      this.publish();
      // A saved message can only be sent from here when saved offers outlast a restart.
      if (this.connection.hostWrites?.keeps) {
        await this.restoreDeliveries();
        for (const item of this.deliveries.values()) this.showDelivery(item);
      }
      const active = this.activeId ? this.entries.get(this.activeId) : undefined;
      if (active && !active.loaded) await this.refreshHistory(active);
    } finally { this.discovering = false; }
  }
  /** Access through this Mac ended: nothing it listed stays on screen. */
  private forgetLocal(): void {
    if ([...this.entries.values()].some(entry => entry.local)) this.localRefusedFor = this.connection.view.account?.id;
    for (const [id, entry] of this.entries) if (entry.local) this.entries.delete(id);
    if (this.activeId && !this.entries.has(this.activeId)) this.activeId = undefined;
    this.publish();
  }
  private get messageReplyAvailability(): MessageReplyAvailability {
    const { connected, presence } = this.connection.view;
    if (!connected || presence?.daemonConnected === false) return 'offline';
    if (!this.ready || !presence?.runtime) return 'checking';
    return presence.runtime.features.includes('message-replies') ? 'available' : 'unsupported';
  }
  private requireMessageReplies(): void {
    const availability = this.messageReplyAvailability;
    if (availability !== 'available') throw new Error(messageReplyNotice[availability]);
  }
  private publish(): void {
    if (this.searchRead && !this.searchRead.current()) this.searchRead.controller.abort();
    this.olderHistory.select(this.ready && !this.closed ? this.activeId : undefined, this.historyGeneration);
    this.revision++;
    if (this.painting) return;
    // A stream changes the transcript many times a second, and each push costs both processes tens of
    // milliseconds. A change after a quiet spell still goes out at once.
    this.painting = setTimeout(() => {
      this.painting = undefined;
      this.emit({ type: 'snapshot', snapshot: this.snapshot });
      this.pushedAt = performance.now();
    }, Math.max(32, this.pushedAt + 150 - performance.now()));
  }
  private get usageAvailability() {
    return computerAvailability(this.connection.view.presence, this.online ? 'online' : 'offline', 'usage');
  }
  private usageRevision = 0;
  private get accountUsageContext() {
    const entry = this.activeId && this.entries.get(this.activeId);
    const presence = this.connection.view.presence;
    if (!entry || !entry.loaded || !entry.workspace.repoId || !this.ready || !this.attachmentIdentity ||
        !computerAvailability(presence, this.online ? 'online' : 'offline', 'account-usage').canSend) return;
    const { repoId, workerId } = entry.workspace;
    const provider = entry.providerChoice ?? this.provider(entry);
    // Do not forward session handles or allow the renderer to choose a repository.
    const scope = createHash('sha256').update(JSON.stringify([this.epoch, this.attachmentReconnect,
      this.usageRevision, this.activeId, entry.resume, provider, presence?.runtime?.providers])).digest('hex');
    return { scope, repoId, workerId, provider };
  }
  private async readAccountUsage({ scope, inspect }: Requests['readAccountUsage']['input']) {
    const context = this.accountUsageContext;
    if (!context || context.scope !== scope) throw Error('Usage context changed');
    const { repoId, workerId, provider } = context;
    const query = AccountUsageQuerySchema.parse({ repoId, workerId, provider, inspect });
    const response = await this.request({ id: uuidv7(), kind: 'account-usage', query });
    if (response.kind !== 'account-usage' || this.accountUsageContext?.scope !== scope) throw Error('Usage context changed');
    const result = AccountUsageResultSchema.parse(response.result);
    const expected = inspect ?? result.active;
    if (result.reading.provider !== expected.provider || result.reading.id !== expected.id) throw Error('Usage account changed');
    return result;
  }
  private get subscriptionUsage(): SubscriptionUsage {
    const scope = this.epoch;
    const sections: SubscriptionUsage['sections'] = [];
    const presence = this.connection.view.presence;
    const accountScope = this.accountUsageContext?.scope;
    if (accountScope) return { scope, sections, accountScope };
    // Never present a provider default as the owner of a routed conversation.
    const features = presence?.runtime?.features ?? this.knownFeatures;
    if (features?.some(f => f === 'provider-accounts' || f === 'account-usage') ||
        USAGE_PROVIDERS.some(p => presence?.runtime?.providers[p].accountScoped))
      return { scope, sections, notice: !this.ready ? 'Computer offline' : features?.includes('account-usage')
        ? 'Open a workspace to check usage.' : 'Update Lucidity on your computer to check account usage.' };
    const availability = this.usageAvailability;
    const offline = !this.online ? 'Computer offline'
      : availability.state === 'update' ? 'Update Lucidity on your computer' : undefined;
    if (this.attachmentIdentity) for (const provider of USAGE_PROVIDERS) {
      const auth = presence?.runtime?.providers[provider].auth;
      const reading = this.usageReadings.get(provider);
      if (auth === 'login_required' || (auth !== 'authenticated' && !reading?.data)) continue;
      const canRead = availability.canSend && auth === 'authenticated';
      const loading = canRead && reading?.loading === true;
      const notice = offline ?? (!canRead ? 'Checking provider sign-in' : loading ? 'Refreshing'
        : reading?.failed ? (reading.data ? 'Couldn’t refresh' : 'Couldn’t check usage') : undefined);
      sections.push({ provider, canRead, loading, data: reading?.data, notice,
        checked: !!(reading?.data || reading?.failed),
        stale: !canRead || loading || !!reading?.failed || !reading?.checkedAt });
    }
    const notice = offline ?? (USAGE_PROVIDERS.every(provider => presence?.runtime?.providers[provider].auth === 'login_required')
      ? 'Sign in to Claude or Codex on your computer.' : 'No subscription usage available yet.');
    return { scope, sections, notice: sections.length ? undefined : notice };
  }
  private async readUsage({ scope, refresh }: Requests['readUsage']['input']): Promise<void> {
    if (this.closed || scope !== this.epoch) return;
    const reads = this.subscriptionUsage.sections.filter(section => section.canRead).map(async ({ provider }) => {
      const previous = this.usageReadings.get(provider);
      if (previous?.loading || (!refresh && previous?.checkedAt !== undefined && Date.now() - previous.checkedAt < USAGE_MAX_AGE)) return;
      const pending: UsageReading = { data: previous?.data, loading: true };
      this.usageReadings.set(provider, pending);
      this.publish();
      let result: UsageReading;
      try {
        const response = await this.request({ id: uuidv7(), kind: 'usage', provider });
        if (response.kind !== 'usage' || response.usage.provider !== provider || response.usage.status !== 'available')
          throw new Error('Usage unavailable');
        result = { data: response.usage, checkedAt: Date.now() };
      } catch {
        result = { data: pending.data, failed: true };
      }
      if (this.usageReadings.get(provider) !== pending) return;
      this.usageReadings.set(provider, result);
      this.publish();
    });
    await Promise.all(reads);
  }
  /** `settled` marks a failure that already exhausted its own retries, so it is shown at once. */
  private background(operation: Promise<unknown>, entry?: Conversation, settled = false): void {
    const epoch = this.epoch;
    const generation = this.historyGeneration;
    void operation.catch((error) => {
      if (epoch !== this.epoch || generation !== this.historyGeneration || this.closed) return;
      if (entry && this.entries.get(entry.workspace.id) !== entry) return;
      // A worktree that is archiving or still setting up refuses reads; that is its state, not a failure.
      if ((entry && this.archiving.has(entry)) || (error && error.code === WORKTREE_UNAVAILABLE_CODE)) return;
      this.emit({ type: 'hostError', message: error instanceof Error ? error.message : String(error),
        ...(error && typeof error.code === 'string' ? { code: error.code } : {}),
        ...(entry ? { workspaceId: entry.workspace.id } : {}), ...(settled ? { settled } : {}) });
    });
  }
  private entry(id: unknown): Conversation {
    if (typeof id !== 'string' || !this.entries.has(id)) throw new Error('Select Main or a worktree on your paired computer.');
    return this.entries.get(id)!;
  }
  private project(entry: Conversation) {
    const pending = [...this.deliveries.values()].filter(item => item.workspaceId === entry.workspace.id);
    entry.project ??= createConversationProjector(entry.workspace.id);
    const steering = entry.pendingSteering;
    const view = entry.project([...entry.runs.values()].filter(run => !this.deliveries.has(run.requestId)).map(run =>
      steering?.targetId === run.requestId && !run.steering?.some(item => item.id === steering.instruction.id)
        ? mergeRun(run, { ...run, steering: [steering.instruction] }) : run), entry.legacy, entry.workspace.provider, entry.historyOrder);
    const computer = this.connection.view.presence?.computer?.name || 'your computer';
    const account = pending.length ? this.exclusive(entry) : undefined;
    if (steering) view.messages = view.messages.map(message => message.id === `${steering.instruction.id}:user`
      ? { ...message, delivery: { id: steering.instruction.id, retryable: false, transient: true,
        label: steering.confirming ? `Checking that ${computer} received this…` : `Sending to ${computer}…` } } : message);
    const overlays: typeof view.messages = [];
    const pendingPrompts: typeof view.messages = [];
    for (const item of pending) {
      if (isShellDelivery(item)) {
        const progress = this.connection.doctorProgress?.(item.request.id);
        const label = item.error || (!this.online ? `Waiting for ${computer} to reconnect` :
          progress?.phase === 'waiting_for_work' ? 'Waiting for current work to finish…' :
          progress?.phase === 'needs_action' ? this.doctorProblem(progress.problem) :
          this.connection.view.presence?.readOnly !== false ? 'Waiting for the computer connection…' :
          'Preparing your computer to run this command…');
        overlays.push({ id: `pending-shell:${item.request.id}`, role: 'notice', text: `!${item.request.command}`, at: item.createdAt,
          delivery: { id: item.request.id, retryable: !!item.error, label } });
        continue;
      }
      const { request } = item;
      const previewImages = item.previewImages ?? request.images;
      const projected = conversationView(entry.workspace.id, [{ requestId: request.id, prompt: request.prompt, replyTo: request.replyTo,
        files: request.files, images: previewImages, imageOnly: request.imageOnly, fileNames: [...(request.files?.map(file => file.name) ?? []), ...(item.uploadedDocuments?.map(file => file.name) ?? [])],
        frames: [], terminated: false, submittedWhileIdle: item.submittedWhileIdle ?? !request.afterRequestId }], [], entry.workspace.provider);
      const connected = this.online && this.ready && this.connection.view.presence?.readOnly === false;
      const waitingForRoute = checkingAccountRoute(account);
      const error = this.savedDeliveryError(entry, item);
      const removable = !!item.unsent && !this.savingDeliveries.has(request.id);
      const delivery = { id: request.id, retryable: !!error, removable,
        ...(connected && !error && (!waitingForRoute || account?.state === 'checking') ? { transient: true } : {}),
        label: error || (!this.online ? `Waiting for ${computer} to reconnect` : !this.ready ? 'Waiting for your computer to be ready'
          : account?.state === 'repository-unknown' ? `Waiting for ${computer} to identify this repository`
          : account?.state === 'unavailable' ? `Waiting for ${computer} to respond`
          : !connected ? 'Waiting for the computer connection…' : `Sending to ${computer}…`) };
      // Request UUIDs are generated on this device. Pending prompts follow the
      // retained transcript until a daemon event gives them a comparable time.
      pendingPrompts.push(...projected.messages.map(message => ({ ...message, delivery })));
      view.queue.push(...projected.queue.map(prompt => ({ ...prompt, delivery })));
    }
    if (entry.shell?.length) overlays.push(...entry.shell.map(shell => ({
      id: `shell:${shell.id}`, role: 'notice' as const, text: '', at: shell.startedAt, shell,
    })));
    if (overlays.length) view.messages = insertConversationOverlays(view.messages, overlays);
    view.messages.push(...pendingPrompts);
    const active = view.activeId ? entry.runs.get(view.activeId) : undefined;
    const queueState = active?.frames.slice().reverse().find(frame => frame.type === 'queue_state');
    const explicitlyBlocked = queueState?.state === 'running' && queueState.steeringBlocked === 'linked-reply';
    // Keep the history fallback until the computer reports a running state and can return a steering refusal.
    const useHandoff = queueState?.state !== 'running' || !this.features?.includes('steer-unavailable-receipt');
    const linkedReply = explicitlyBlocked || (useHandoff && active?.agentHandoff?.continuationOf);
    return { ...view, queueSteeringBlocked: linkedReply ? 'linked-reply' as const : undefined };
  }
  private get shellAvailable() { return this.connection.view.presence?.runtime?.features.includes('shell-commands') ?? false; }
  private shellRevision(entry: Conversation) {
    // A Worker has a fixed revision. Only Main history carries a checkout revision.
    return entry.workspace.workerId ? '0' : entry.revision;
  }
  /** Read history a few times for a correction whose reply was lost; only a correction that never appears is reported. */
  private async confirmSteering(entry: Conversation, targetId: string, id: string): Promise<void> {
    const delivered = () => !!entry.runs.get(targetId)?.steering?.some(item => item.id === id);
    const base = this.deliveryOptions.retryMs ?? 2000, epoch = this.epoch;
    try {
      for (const factor of [1, 2.5, 5]) {
        await new Promise(resolve => setTimeout(resolve, base * factor));
        if (this.closed || epoch !== this.epoch || this.entries.get(entry.workspace.id) !== entry || delivered()) return;
        try { await this.history(entry); } catch { /* The next read tries again. */ }
        if (delivered()) return;
      }
      throw new Error('Your computer didn’t confirm your correction. If it’s missing from the conversation, send it again.');
    } finally {
      if (entry.pendingSteering?.instruction.id === id) { entry.pendingSteering = undefined; this.publish(); }
    }
  }
  private async readShell(entry: Conversation): Promise<void> {
    if (!this.shellAvailable) return;
    if (entry.shellLoading) return entry.shellLoading;
    const signal = this.latestHistoryReads.signal;
    const operation = (async () => {
      const result = ShellCommandSchema.array().parse(await this.io(entry, { action: 'shellList' }, signal));
      if (signal.aborted || this.entries.get(entry.workspace.id) !== entry) return;
      // A start may finish after the first receipt lookup. Only the scoped receipt
      // can settle the saved attempt, even if another command has identical text.
      for (const record of result) {
        const item = this.deliveries.get(record.id);
        if (item && isShellDelivery(item) && item.error && item.attempted && item.identity === this.identity &&
          item.workspaceId === entry.workspace.id && item.request.command === record.command)
          void this.deliverShell(item, true);
      }
      if (JSON.stringify(entry.shell) !== JSON.stringify(result)) { entry.shell = result; this.publish(); }
    })();
    entry.shellLoading = operation;
    try { await operation; } finally { entry.shellLoading = undefined; entry.shellReadAt = Date.now(); }
  }
  private async startShell(entry: Conversation, command: unknown): Promise<void> {
    this.requireControl(entry);
    const revision = this.shellRevision(entry);
    if (!entry.loaded || !this.identity || revision === undefined) throw new Error('Wait for this conversation to reconnect.');
    if (this.sending.has(entry) || [...this.deliveries.values()].some(item => isShellDelivery(item) && !item.error && item.workspaceId === entry.workspace.id))
      throw new Error('A command is already waiting for this computer.');
    const op = WorkspaceIOCommandSchema.parse({ ...this.scope(entry), operation: { action: 'shellStart', id: uuidv7(), command } }).operation;
    if (op.action !== 'shellStart') return;
    const item: ShellDelivery = { version: 2, identity: this.identity, workspaceId: entry.workspace.id, revision,
      createdAt: Date.now(), attempted: false, request: { kind: 'shell', id: op.id, command: op.command, ...this.scope(entry) } };
    this.sending.add(entry); this.publish();
    try {
      await this.deliveryStore.put(item);
      if (this.identity !== item.identity || this.entries.get(entry.workspace.id) !== entry || this.closed) return;
      this.deliveries.set(item.request.id, item);
    } finally { this.sending.delete(entry); this.publish(); }
    await this.deliver(item);
  }
  private doctorProblem(problem: DoctorProgress['problem']) {
    if (problem === 'unknown_client') return 'Update Lucidity Build on this device to continue. Your command is saved.';
    if (problem === 'startup') return 'Your computer restored its previous version. Your command is saved for recovery.';
    if (problem === 'verification') return 'The computer update could not be verified. Your command is saved.';
    if (problem === 'live_capability') return 'Your computer could not confirm command support. Your command is saved.';
    return 'No compatible published update is available yet. Your command is saved.';
  }
  private async deliverShell(item: ShellDelivery, verifyOnly = false): Promise<void> {
    const id = item.request.id, entry = this.entries.get(item.workspaceId), epoch = this.epoch;
    if ((item.error && !verifyOnly) || !entry || this.closed || this.deliveries.get(id) !== item) return;
    if (this.deliveryBusy.has(id)) { this.scheduleDelivery(item); return; }
    const current = () => !this.closed && epoch === this.epoch && this.identity === item.identity &&
      this.deliveries.get(id) === item && this.entries.get(item.workspaceId) === entry;
    this.deliveryBusy.add(id);
    try {
      const computerId = this.connection.view.presence?.computer?.id;
      if (!this.online || !computerId) return;
      const features = this.connection.view.presence?.runtime?.features ?? [];
      if (!DOCTOR_SHELL_FEATURES.every(feature => features.includes(feature))) {
        if (verifyOnly) return;
        if (!this.connection.ensureCapability) { this.failDelivery(item, 'Install the managed Lucidity updater on your computer to continue. Your command is saved.'); return; }
        try { this.connection.ensureCapability({ type: 'doctor_ensure', protocol: 1, id, computerId, capability: 'shell-commands' }); }
        catch (error) { this.failDelivery(item, error instanceof Error ? error.message : 'Computer recovery needs attention. Your command is saved.'); }
        return;
      }
      if (!this.ready || !entry.loaded) return;
      const scope: Pick<WorkspaceIOCommand, 'repoId' | 'workerId' | 'checkout'> = this.scope(entry), request = item.request;
      if (scope.repoId !== request.repoId || scope.workerId !== request.workerId || scope.checkout !== request.checkout || this.shellRevision(entry) !== item.revision) {
        if (verifyOnly) return;
        this.failDelivery(item, 'This conversation or worktree changed. The saved command was not replayed.'); return;
      }
      const receipt = ShellReceiptSchema.parse(await this.io(entry, { action: 'shellReceipt', id, command: request.command, expectedRevision: item.revision }));
      if (!current()) return;
      if (verifyOnly && receipt.state !== 'recorded') return;
      if (receipt.id !== id || receipt.revision !== item.revision || receipt.state === 'conflict' || receipt.state === 'unavailable') {
        this.failDelivery(item, 'Your computer could not verify this command. It was not replayed.'); return;
      }
      if (receipt.state === 'recorded') {
        if (receipt.command.command !== request.command || receipt.command.id !== id) throw new Error('Command receipt mismatch');
        entry.shell = [...(entry.shell ?? []).filter(record => record.id !== id), receipt.command];
        this.confirmDelivery(id, true); return;
      }
      if (item.attempted) { this.failDelivery(item, 'The command outcome is uncertain. Check your computer before trying it again.'); return; }
      this.requireControl(entry);
      await entry.shellLoading;
      if (!current()) return;
      const attempted = { ...item, attempted: true };
      await this.deliveryStore.put(attempted);
      if (!current()) return;
      this.deliveries.set(id, attempted);
      // Persist before dispatch. A crash in this window stays uncertain, never replayed.
      this.requireControl(entry);
      if (!this.ready || !entry.loaded || this.shellRevision(entry) !== item.revision) { this.scheduleDelivery(attempted); return; }
      try {
        const record = ShellCommandSchema.parse(await this.io(entry, { action: 'shellStart', id, command: request.command, expectedRevision: item.revision }));
        if (epoch !== this.epoch || this.deliveries.get(id) !== attempted || this.entries.get(item.workspaceId) !== entry) return;
        if (record.id !== id || record.command !== request.command) throw new Error('Command receipt mismatch');
        entry.shell = [...(entry.shell ?? []).filter(saved => saved.id !== id), record];
        this.confirmDelivery(id, true);
      } finally { this.scheduleDelivery(attempted); }
    } catch {
      // Reconnect always reconciles the exact receipt; it never creates a new ID.
    } finally {
      this.deliveryBusy.delete(id);
      const pending = this.deliveries.get(id);
      if (pending && epoch === this.epoch) this.scheduleDelivery(pending);
      this.publish();
    }
  }
  private sendBlocked(entry: Conversation) {
    return [...this.deliveries.values()].some(item => item.workspaceId === entry.workspace.id && !(isShellDelivery(item) && item.error));
  }
  private hasDelivery(entry: Conversation) { return [...this.deliveries.values()].some(item => item.workspaceId === entry.workspace.id); }
  private async restoreDeliveries(): Promise<void> {
    const identity = this.identity;
    if (!identity || this.deliveriesLoaded === identity) return;
    const saved = await this.deliveryStore.list(identity);
    if (identity !== this.identity || this.closed) return;
    this.deliveriesLoaded = identity;
    for (const item of saved) {
      if (this.deliveries.has(item.request.id)) continue;
      this.deliveries.set(item.request.id, item);
      this.showDelivery(item);
    }
    this.publish();
  }
  private showDelivery(item: StoredDelivery) {
    const entry = this.entries.get(item.workspaceId);
    if (!entry) return;
    entry.workspace.opened = true;
    if (isShellDelivery(item)) { this.scheduleDelivery(item); return; }
    if (!entry.runs.has(item.request.id)) entry.runs.set(item.request.id, { requestId: item.request.id, prompt: item.request.prompt,
      replyTo: item.request.replyTo, frames: [], terminated: false,
      files: item.request.files, uploadedDocuments: item.uploadedDocuments, images: item.previewImages ?? item.request.images, imageOnly: item.request.imageOnly,
      fileNames: [...(item.request.files?.map(file => file.name) ?? []), ...(item.uploadedDocuments?.map(file => file.name) ?? [])],
      submittedWhileIdle: item.submittedWhileIdle ?? !item.request.afterRequestId, localDraft: true });
    this.runOwners.set(item.request.id, entry);
    this.scheduleDelivery(item);
  }
  private scheduleDelivery(item: StoredDelivery, delay?: number) {
    const id = item.request.id;
    if (this.closed || item.error || item.identity !== this.identity) return;
    if (this.deliveryTimers.has(id)) {
      if (delay === undefined) return;
      clearTimeout(this.deliveryTimers.get(id));
    }
    const timer = setTimeout(() => {
      this.deliveryTimers.delete(id);
      // The saved message may have been rewritten since this was scheduled.
      const latest = this.deliveries.get(id);
      if (latest) void this.deliver(latest);
    }, delay ?? this.deliveryOptions.retryMs ?? 5000);
    timer.unref?.(); this.deliveryTimers.set(id, timer);
  }
  private confirmDelivery(id: string, verified = false) {
    const item = this.deliveries.get(id); if (!item) return;
    // Recovery IDs are shared across devices. A frame proves that some message
    // arrived, but only the saved request digest proves that this draft arrived.
    if (!isShellDelivery(item) && (item.frozen || item.request.recoveryOf) && !verified) { this.scheduleDelivery(item); return; }
    if (this.codeTrace.enabled && !isShellDelivery(item) && isOrdinaryCodeTraceRequest(item.request))
      this.codeTrace.first(id, 'acceptance_observed');
    this.deliveries.delete(id); clearTimeout(this.deliveryTimers.get(id)); this.deliveryTimers.delete(id);
    this.deliveryChecks.delete(id); this.firstSends.delete(id); this.relayOnly.delete(id);
    const entry = this.entries.get(item.workspaceId);
    if (entry) entry.providerChoice = undefined;
    // A stale disk receipt can only cause another lookup, never a new message ID.
    void this.deliveryStore.remove(item.identity, id).catch(() => {});
    this.publish();
  }
  private failDelivery(item: StoredDelivery, message: string) {
    if (this.deliveries.get(item.request.id) !== item) return;
    const failed = { ...item, error: message };
    this.deliveries.set(item.request.id, failed);
    this.deliveryChecks.delete(item.request.id);
    clearTimeout(this.deliveryTimers.get(item.request.id)); this.deliveryTimers.delete(item.request.id);
    void this.deliveryStore.put(failed).catch(() => {});
    this.publish();
  }
  private savedDeliveryError(entry: Conversation, item: Delivery): string | undefined {
    // The old message covered both an unknown route and genuine restrictions. LUCI-639 tracks this display fallback.
    if (item.error === LEGACY_ACCOUNT_DELIVERY_ERROR && entry.loaded && item.identity === this.identity &&
        (entry.revision ?? '0') === item.revision && entry.workspace.repoId === item.request.repoId &&
        entry.workspace.workerId === item.request.workerId && this.accountRoutes.isVerifiedOrdinary(this.routeTarget(entry)))
      return 'Review this saved message before trying again.';
    return item.error;
  }
  /** The relay says this Desktop holds Code control. */
  private get holdsControl(): boolean {
    const presence = this.connection.view.presence;
    return presence?.readOnly === false && !!presence.controllerId && presence.controllerId === presence.deviceId;
  }
  private get controlsQueuedDelivery(): boolean {
    const presence = this.connection.view.presence;
    return this.ready && this.connection.client?.supportsRetainedControl !== false &&
      (presence?.automaticControl ? this.holdsControl && presence.controlRevision !== undefined : presence?.readOnly === false);
  }
  private guardsSavedUpload(item: Delivery): boolean {
    return !!item.unsent && !!item.request.images?.length && this.foregroundImageSaves.get(item) !== this.attachmentReconnect;
  }
  private waitsForUploadGuard(item: Delivery): boolean {
    const images = item.request.images;
    return !!images?.length && this.guardsSavedUpload(item) && !!this.features?.includes('image-uploads') &&
      this.connection.client?.supportsRetainedUpload === false && !this.imageUploads.ready(images);
  }
  private matchesDeliveryIdentity(identity: string, requireComputer: boolean): boolean {
    const { auth, signInRequired, account, presence } = this.connection.view;
    const [accountId, computerId] = JSON.parse(identity) as string[];
    return auth === 'signed-in' && !signInRequired && account?.id === accountId &&
      ((!requireComputer && presence?.computer === undefined) || presence?.computer?.id === computerId);
  }
  private async deliver(item: StoredDelivery): Promise<void> {
    if (isShellDelivery(item)) return this.deliverShell(item);
    const id = item.request.id, entry = this.entries.get(item.workspaceId), epoch = this.epoch;
    if (item.error || !entry || this.closed || this.savingDeliveries.has(id) || this.deliveries.get(id) !== item || item.identity !== this.identity) return;
    if (this.deliveryBusy.has(id)) { this.scheduleDelivery(item); return; }
    if (this.earlierDelivery(item)) { this.scheduleDelivery(item); return; }
    const retainedControl = item.waitForReconnect || item.retainControl;
    if (!this.ready) return retainedControl ? this.scheduleDelivery(item) : this.deliverDirect(item, entry);
    // Still the row read from this Mac. The computer's own list replaces it shortly.
    if (entry.local) { this.scheduleDelivery(item); return; }
    if (retainedControl && !this.matchesDeliveryIdentity(item.identity, true)) return;
    if (retainedControl && !entry.loaded) return this.scheduleDelivery(item);
    const account = this.exclusive(entry);
    // Do not upload or spend delivery retries while waiting for a fresh route.
    if (checkingAccountRoute(account)) return this.awaitRoute(id);
    if (item.unsent && account && (item.waitForReconnect || account.state !== 'ready' || item.request.provider !== 'codex')) {
      this.failDelivery(item, accountDeliveryError(account));
      return;
    }
    const tagAvailable = (delivery: Delivery) => {
      if (!delivery.request.replyTo) return true;
      const availability = this.messageReplyAvailability;
      if (availability === 'unsupported') this.failDelivery(delivery, messageReplyNotice[availability]);
      return availability === 'available';
    };
    if (!tagAvailable(item)) { this.scheduleDelivery(item); return; }
    const supported = (delivery: Delivery) => {
      const features = this.connection.view.presence?.runtime?.features;
      if (!features?.includes('durable-delivery')) {
        this.failDelivery(delivery, 'Update Lucidity on your computer to finish sending this saved message.'); return false;
      }
      if ((delivery.needsImageUpload || delivery.request.uploadedImages?.length) && !features.includes('image-uploads')) {
        this.failDelivery(delivery, 'Update Lucidity on your computer to finish sending these prepared images.'); return false;
      }
      return true;
    };
    if (!supported(item)) return;
    if (item.frozen) return this.deliverVerifiedCode(item, entry);
    // A message that never left goes straight to the agent on this Mac. Sending from a device without
    // control stays on the relay, because that send is what takes control back.
    if (!retainedControl && (item.unsent || this.firstSends.has(id)) && !this.relayOnly.has(id) && this.holdsControl &&
        this.directRoute(item, entry)) return this.deliverDirect(item, entry);
    const guardedUpload = this.guardsSavedUpload(item);
    this.deliveryBusy.add(id);
    let latest = item;
    let uploading = false, retryDelay: number | undefined;
    const current = () => !this.savingDeliveries.has(id) && !this.closed && epoch === this.epoch && this.deliveries.get(id) === latest && this.entries.get(item.workspaceId) === entry;
    const connection = this.attachmentReconnect;
    const checks = (this.deliveryChecks.get(id) ?? 0) + 1;
    this.deliveryChecks.set(id, checks);
    // Check once more after the last dispatch so a lost acknowledgement can settle the outbox.
    const lastCheck = checks >= MAX_DELIVERY_CHECKS;
    const unconfirmed = 'Your computer hasn’t confirmed this message. It’s saved here.';
    // A message that has never been dispatched cannot already be on the computer, and the
    // computer refuses it if the conversation has changed, so only a retry asks first.
    const first = this.firstSends.has(id);
    try {
      if (!first) {
        const lookup = this.codeTrace.enabled && isOrdinaryCodeTraceRequest(item.request)
          ? this.codeTrace.next(id, 'delivery_status_start') : undefined;
        const status = { action: 'delivery-status' as const, ...this.scope(entry), requestId: id };
        const saved = await askAgain(signal => this.command(status, signal), this.askAgainMs, this.latestHistoryReads.signal);
        if (!current() || !this.ready || connection !== this.attachmentReconnect) return;
        const receipt = saved.delivery;
        const digest = item.request.recoveryOf
          ? createHash('sha256').update(JSON.stringify(CodeRequestSchema.parse(item.request))).digest('hex') : undefined;
        const decision = codeReceiptDecision(receipt, id, item.revision, digest);
        if (!receipt || decision === 'invalid') throw new Error('Missing delivery status');
        if (decision === 'conflict') {
          this.failDelivery(item, receipt.requestDigest
            ? 'This conversation continued with a different message. Your saved message is kept.'
            : 'Your computer could not verify this saved message. Update Lucidity and try again.');
          return;
        }
        if (decision === 'accepted' || decision === 'accepted-previous-revision') {
          if (lookup !== undefined) this.codeTrace.emit(id, 'delivery_status_accepted', undefined, lookup);
          if (decision === 'accepted-previous-revision') return this.acceptedBeforeConversationChanged(id, entry);
          this.confirmDelivery(id, true); this.scheduleHistory(entry); return;
        }
        if (lookup !== undefined && receipt.state === 'missing')
          this.codeTrace.emit(id, 'delivery_status_missing', undefined, lookup);
        if (decision === 'unavailable') { this.failDelivery(item, 'This message needs attention on your computer before it can continue.'); return; }
        if (decision === 'changed') { this.failDelivery(item, CONVERSATION_CHANGED); return; }
      }
      if (!this.ready) return;
      if (this.waitsForUploadGuard(item) ||
          ((retainedControl || guardedUpload) ? !this.controlsQueuedDelivery : this.connection.view.presence?.readOnly !== false)) {
        this.deliveryChecks.set(id, checks - 1);
        this.held.add(id);
        return;
      }
      if (!entry.workspace.writable || this.archiving.has(entry)) {
        if (lastCheck) this.failDelivery(item, 'This conversation can’t send right now. Your message is saved here.');
        return;
      }
      if (checkingAccountRoute(this.exclusive(entry))) {
        this.deliveryChecks.set(id, checks - 1);
        return this.awaitRoute(id);
      }
      // A message that never left gets its upload attempt, so a failure shows its own reason.
      if (lastCheck && !item.unsent) { this.failDelivery(item, unconfirmed); return; }
      if (item.unsent) {
        uploading = true;
        const ready = await this.prepareSaved(item, guardedUpload);
        uploading = false;
        if (!current() || !this.ready || connection !== this.attachmentReconnect || !supported(item)) return;
        // Once the wire payload is being committed, removal must wait for a receipt.
        this.savingDeliveries.add(id);
        try { await this.deliveryStore.put(ready); }
        finally { this.savingDeliveries.delete(id); }
        if (!current()) return;
        latest = ready; this.deliveries.set(id, ready);
        if (!this.ready || connection !== this.attachmentReconnect) return;
        // Receipt checks count from this first dispatch.
        this.deliveryChecks.set(id, 1);
        if (!latest.waitForReconnect && !latest.retainControl) this.requireControl(entry);
      }
      if (!supported(latest) || !tagAvailable(latest)) {
        if (current()) this.deliveryChecks.set(id, checks - 1);
        return;
      }
      const lock = this.exclusive(entry);
      if (lock && (latest.waitForReconnect || lock.state !== 'ready' || latest.request.provider !== 'codex')) {
        if (checkingAccountRoute(lock)) { this.deliveryChecks.set(id, checks - 1); this.awaitRoute(id); }
        else this.failDelivery(latest, accountDeliveryError(lock));
        return;
      }
      if (latest.waitForReconnect || latest.retainControl) {
        if (!this.matchesDeliveryIdentity(latest.identity, true)) return;
        if (!this.controlsQueuedDelivery) {
          this.deliveryChecks.set(id, checks - 1);
          this.held.add(id);
          return;
        }
        if ((entry.revision ?? '0') !== latest.revision || entry.workspace.repoId !== latest.request.repoId ||
            entry.workspace.workerId !== latest.request.workerId) {
          this.failDelivery(latest, CONVERSATION_CHANGED);
          return;
        }
        if (!entry.workspace.writable || this.archiving.has(entry)) return;
      }
      this.firstSends.delete(id);
      this.connection.client!.watchTurn(id, 0, false); this.watches.add(id);
      this.sendCodeRequest(latest.request, latest.waitForReconnect || latest.retainControl);
    } catch (error) {
      if (!current() || !this.ready || connection !== this.attachmentReconnect || this.connection.view.presence?.readOnly !== false) return;
      if (checkingAccountRoute(this.exclusive(entry))) {
        this.deliveryChecks.set(id, checks - 1);
        this.awaitRoute(id);
      } else if (uploading && error instanceof AttachmentConnectionError) {
        // No code was dispatched. Retry the saved bytes without spending the receipt retry budget.
        const base = this.deliveryOptions.retryMs ?? 5000;
        retryDelay = Math.min(30_000, base * 2 ** Math.min(checks - 1, 3));
      } else if (uploading || lastCheck) {
        this.failDelivery(latest, latest.unsent && error instanceof Error ? `${error.message} Your message is saved here.` : unconfirmed);
      }
    } finally {
      this.deliveryBusy.delete(id);
      if (current()) {
        if (!this.ready || connection !== this.attachmentReconnect) this.deliveryChecks.delete(id);
        this.scheduleDelivery(latest, this.ready && connection !== this.attachmentReconnect ? 0 : retryDelay);
      }
      this.publish();
    }
  }
  /** What a same-Mac offer names for this conversation: its worktree, or its repository's Main. */
  private sameMacTarget(entry: Conversation) {
    const { repoId, workerId, mode } = entry.workspace;
    if (!repoId || (mode === 'in-place') === !!workerId) return;
    return { repoId, ...(workerId ? { workerId } : {}) };
  }
  /** A writable conversation with no account lock. Main is writable when the computer allows coding
   * there. One Desktop only knows from this Mac counts once the agent has confirmed a saved offer. */
  private takesSameMac(entry: Conversation) {
    const target = this.sameMacTarget(entry);
    if (!target || this.archiving.has(entry) || this.exclusive(entry)) return false;
    return entry.local ? !!this.connection.hostWrites?.holds(target) : !!entry.workspace.writable;
  }
  private changeable(entry: Conversation) { return !!entry.workspace.writable || (!!entry.local && this.takesSameMac(entry)); }
  /** What the computer could do: as last heard, or as saved with the offers. */
  private get remembered() { return this.knownFeatures ?? this.connection.hostWrites?.features; }
  private coveredHere(entry: Conversation) {
    return this.takesSameMac(entry) && !!this.connection.hostWrites?.covers(this.sameMacTarget(entry)!);
  }
  private wifiTarget(entry: Conversation) {
    const target = this.sameMacTarget(entry);
    if (target?.workerId) return { repoId: target.repoId, workerId: target.workerId };
  }
  private coveredByWifi(entry: Conversation) {
    const target = this.wifiTarget(entry);
    return !!target && this.takesSameMac(entry) && !!this.connection.pairedLan?.writes?.covers(target);
  }
  /** Same-Mac sends can address Main. Wi-Fi sends carry plain Worktree text. */
  private directRoute(item: Delivery, entry: Conversation) {
    const target = this.sameMacTarget(entry);
    if (item.frozen || !target || !this.takesSameMac(entry) || item.request.repoId !== target.repoId ||
        item.request.workerId !== target.workerId || !isSameMacSend(item.request) || !this.fitsDirect(item.request)) return;
    const { hostWrites, pairedLan } = this.connection;
    if (hostWrites?.covers(target)) return (limits?: HostWriteLimits) => hostWrites.route(target, limits);
    const wifi = this.wifiTarget(entry);
    const wifiWrites = pairedLan?.writes;
    const { imageOnly, images, files, uploadedImages, uploadedFiles, handoff, replyTo } = item.request;
    if (wifi && wifiWrites?.covers(wifi) && !imageOnly && !images?.length && !files?.length &&
        !uploadedImages?.length && !uploadedFiles?.length && !handoff && !replyTo)
      return (limits?: HostWriteLimits) => wifiWrites.route(wifi, limits);
  }
  /** Only attachments can make a message large. They cross the socket with it, so no upload is needed. */
  private fitsDirect(request: Delivery['request']) {
    const inline = [...request.images ?? [], ...request.files ?? []]
      .reduce((size, item) => size + item.dataBase64.length, 0);
    return inline + (request.handoff?.transcript.length ?? 0) * 3 + request.prompt.length * 3 < DIRECT_SEND_LIMIT - 65_536;
  }
  /** Offer the message to the computer without the relay, whether or not the relay is up. A refusal is
   * final. Anything that may have left is checked by receipt before any route sends it again. */
  private async deliverDirect(item: Delivery, entry: Conversation) {
    const id = item.request.id, epoch = this.epoch;
    const openRoute = this.directRoute(item, entry);
    if (!openRoute) { this.scheduleDelivery(item); return; }
    let latest = item;
    const kept = () => !this.closed && epoch === this.epoch && this.deliveries.get(id) === latest &&
      this.entries.get(item.workspaceId) === entry;
    const current = () => kept() && !this.savingDeliveries.has(id) && this.connection.view.auth === 'signed-in' &&
      (!this.ready || this.holdsControl);
    const unsure = 'Your computer could not safely confirm this saved message. Review the conversation before retrying.';
    this.deliveryBusy.add(id);
    try {
      // With the relay up there is somewhere else to go, so a slow agent gets little time.
      const route = await openRoute(this.ready ? QUICK_DIRECT : undefined);
      if (!route || !current()) return;
      const frozen = freezeSameMacSend(route.scope, item.request, codeDigest);
      if (item.unsent || this.firstSends.has(id)) {
        if (item.unsent) {
          // Persist before dispatch. A crash after this is checked, never replayed blindly.
          const sent = { ...item, unsent: undefined, needsImageUpload: undefined,
            ...(item.needsImageUpload ? { previewImages: item.request.images } : {}) };
          this.savingDeliveries.add(id);
          try { await this.deliveryStore.put(sent); }
          finally { this.savingDeliveries.delete(id); }
          if (!current()) return;
          latest = sent; this.deliveries.set(id, sent);
        }
        this.firstSends.delete(id);
        // The computer also puts this turn's output on the relay.
        if (this.ready) { this.connection.client?.watchTurn(id, 0, false); this.watches.add(id); }
      } else {
        // The relay's receipt check handles every outcome, so it takes over once it is back.
        if (this.ready) return;
        const known = await route.receipt(frozen);
        if (!kept() || known.state === 'unavailable') return;
        if (known.state !== 'receipt') return this.failDelivery(latest, unsure);
        const decision = codeReceiptDecision(known.value, id, item.revision, frozen.digest);
        if (decision === 'accepted') return this.acceptedOnThisMac(id, entry);
        if (decision === 'accepted-previous-revision') return this.acceptedBeforeConversationChanged(id, entry);
        if (decision !== 'resend') return this.failDelivery(latest, decision === 'changed' ? CONVERSATION_CHANGED : unsure);
        if (!current()) return;
        this.firstSends.delete(id);
      }
      const reply = await route.send(frozen);
      if (!kept() || reply.state === 'unavailable') return;
      if (reply.state === 'denied') return this.failDelivery(latest, DIRECT_REFUSAL);
      if (reply.state === 'receipt') {
        const decision = codeReceiptDecision(reply.value, id, item.revision, frozen.digest);
        if (decision === 'accepted') return this.acceptedOnThisMac(id, entry);
        if (decision === 'accepted-previous-revision') return this.acceptedBeforeConversationChanged(id, entry);
        // The agent kept nothing, so the relay would only say the same.
        if (decision === 'changed') return this.failDelivery(latest, CONVERSATION_CHANGED);
      }
      if (this.ready) return;
      this.failDelivery(latest, reply.state === 'review' ? reply.reason : unsure);
    } catch {
      // Unconfirmed. The next attempt asks for the receipt first.
    } finally {
      this.deliveryBusy.delete(id);
      if (this.deliveries.get(id) === latest) {
        // With the relay up it takes over now. Without it, try again later.
        if (this.ready) this.relayOnly.add(id);
        this.scheduleDelivery(latest, this.ready ? 0 : undefined);
      }
      this.publish();
    }
  }
  private acceptedBeforeConversationChanged(id: string, entry: Conversation) {
    entry.runs.delete(id);
    this.runOwners.delete(id);
    this.directTurns.delete(id);
    this.connection.client?.unwatchTurn(id);
    this.watches.delete(id);
    this.confirmDelivery(id, true);
    this.scheduleHistory(entry);
  }
  private acceptedOnThisMac(id: string, entry: Conversation) {
    this.confirmDelivery(id, true);
    // The relay delivers output when it is up. Until then it is read from this Mac.
    if (!entry.runs.get(id)?.terminated) {
      this.connection.client?.watchTurn(id, 0, false);
      this.watches.add(id);
      this.directTurns.set(id, entry);
      this.followDelay = FOLLOW.fast;
      this.followHere();
    }
  }
  private verifiedWriteScope(provider: VerifiedCodeWriteProvider) {
    const { auth, signInRequired, account, presence } = this.connection.view;
    const scope = provider.scope();
    if (scope && auth === 'signed-in' && !signInRequired && scope.accountId === account?.id &&
        scope.computerId === presence?.computer?.id && scope.protocol === presence.runtime?.protocol &&
        this.identity === JSON.stringify([scope.accountId, scope.computerId])) return scope;
  }
  private async deliverVerifiedCode(item: Delivery, entry: Conversation) {
    const id = item.request.id, epoch = this.epoch, connection = this.attachmentReconnect;
    const provider = this.connection.verifiedCodeWrites;
    const frozen = restoreFrozenCodeSend(item.frozen, item.request, codeDigest);
    if (!provider || !frozen) {
      this.failDelivery(item, 'Verified delivery is unavailable for this saved message. Review the conversation before retrying.');
      return;
    }
    const kept = () => !this.closed && epoch === this.epoch && this.deliveries.get(id) === item &&
      this.entries.get(item.workspaceId) === entry;
    const current = () => {
      if (!kept() || !this.ready || connection !== this.attachmentReconnect ||
          this.connection.verifiedCodeWrites !== provider || this.connection.view.presence?.readOnly !== false ||
          !entry.workspace.writable || this.archiving.has(entry) || this.exclusive(entry)) return;
      const scope = this.verifiedWriteScope(provider);
      const { repoId, workerId } = entry.workspace;
      if (scope && repoId && workerId && item.revision === frozen.revision)
        return { scope, repoId, workerId, revision: entry.revision ?? '0' };
    };
    if (!entry.loaded || this.connection.view.presence?.readOnly !== false) { this.scheduleDelivery(item); return; }
    this.deliveryBusy.add(id);
    try {
      // The verified record was saved before the initial delivery was scheduled.
      const result = await deliverFrozenCode(frozen, {
        current, recovering: !this.firstSends.delete(id), save: async () => {},
        routes: verifiedCodeRoutes(provider),
      });
      if (!kept()) return;
      if (result.state === 'denied' || result.state === 'review') {
        this.failDelivery(item, result.reason);
        return;
      }
      if (!this.ready || connection !== this.attachmentReconnect) return;
      if (result.state === 'receipt') {
        this.confirmDelivery(id, true);
        const run = entry.runs.get(id);
        if (!run?.terminated) {
          this.connection.client?.watchTurn(id, run ? this.contiguousSeq(run) : 0);
          this.watches.add(id);
        }
        this.scheduleHistory(entry);
      }
    } catch {
      if (kept()) this.failDelivery(item, 'The computer could not safely confirm this saved message.');
    } finally {
      this.deliveryBusy.delete(id);
      if (kept()) this.scheduleDelivery(item);
    }
  }
  private sendCodeRequest(request: HarnessRequestInput, retainControl?: true) {
    const attempt = this.codeTrace.enabled && isOrdinaryCodeTraceRequest(request)
      ? this.codeTrace.next(request.id, 'transport_attempt') : undefined;
    try {
      this.connection.client!.send(request, retainControl ? { retainControl } : undefined);
      if (attempt !== undefined) this.codeTrace.emit(request.id, 'socket_write', undefined, attempt);
    } catch (error) {
      if (attempt !== undefined) this.codeTrace.emit(request.id, 'transport_error', undefined, attempt);
      throw error;
    }
  }
  /** Messages saved for one conversation go in the order written; each follows the last. */
  private earlierDelivery(item: Delivery): boolean {
    return [...this.deliveries.values()].some(other => !isShellDelivery(other) &&
      other.workspaceId === item.workspaceId && other.request.id < item.request.id);
  }
  /** A removed message cannot be the one that later unsent messages follow. */
  private async relink(removed: Delivery): Promise<void> {
    for (const other of this.deliveries.values()) {
      if (isShellDelivery(other) || !other.unsent || other.request.afterRequestId !== removed.request.id) continue;
      const next = { ...other, request: { ...other.request, afterRequestId: removed.request.afterRequestId } };
      await this.deliveryStore.put(next);
      if (this.deliveries.get(next.request.id) !== other) return;
      this.deliveries.set(next.request.id, next);
      this.scheduleDelivery(next);
    }
  }
  /** Reuse prepared images when possible and keep the originals until acceptance. */
  private async prepareSaved(item: Delivery, guardedUpload: boolean): Promise<Delivery> {
    const { images } = item.request;
    const features = this.connection.view.presence?.runtime?.features ?? [];
    const prepared: Delivery = { ...item, unsent: undefined };
    if (guardedUpload && !item.waitForReconnect) prepared.retainControl = true;
    if (!images?.length || !features.includes('image-uploads')) return prepared;
    const uploads = guardedUpload ? this.savedImageUploads : this.imageUploads;
    let uploadedImages = this.imageUploads.ready(images);
    if (!uploadedImages) {
      await uploads.prepare(images);
      uploadedImages = uploads.ready(images);
    }
    if (!uploadedImages) throw new Error('The images did not finish uploading.');
    return { ...prepared, needsImageUpload: undefined, previewImages: images,
      request: CodeRequestSchema.parse({ ...item.request, images: undefined, uploadedImages }) };
  }
  private catalogContext(entry: Conversation, provider: Provider) {
    const lock = this.exclusive(entry);
    const sessionId = lock && sessionProvider(entry.resume) !== provider ? undefined : entry.resume;
    const key = createHash('sha256').update(JSON.stringify([entry.workspace.id, provider, sessionId,
      this.epoch, this.attachmentReconnect, this.usageRevision, this.accountRoutes.accountRevision, lock?.id,
      this.connection.view.presence?.runtime?.providers?.[provider]?.auth])).digest('hex');
    return { key, sessionId };
  }
  private composerModel(entry: Conversation, provider: Provider) {
    const lock = this.exclusive(entry);
    if (!this.ready || !entry.loaded || (lock && lock.state !== 'ready')) return {};
    const { key } = this.catalogContext(entry, provider);
    const models = this.modelCatalogs.peek(key) ?? [];
    const model = lock?.id && entry.workspace.provider !== provider ? '' : entry.workspace.model;
    const selectedModel = !model || model === 'default'
      ? models.find(option => option.isDefault) ?? models.find(option => option.id === 'default')
      : models.find(option => option.id === model) ?? models.find(option => option.resolvedId === model);
    const resolved = selectedModel?.resolvedId ?? selectedModel?.id;
    const supported = this.knownFeatures?.includes('models') && selectedModel && 'supportsFastMode' in selectedModel && selectedModel.supportsFastMode === true;
    const fastOption = supported && resolved && resolved !== 'default' && resolved.length <= 256 && /^\S+$/.test(resolved) &&
      'fastMode' in CodeRequestSchema.shape
      ? { provider, model: resolved, scope: JSON.stringify([key, model]) } : undefined;
    const discover = this.knownFeatures?.includes('models') || !model || model === 'default' ||
      (provider === 'claude' && /^(opus|sonnet|haiku)(\[1m\])?$/.test(model));
    return { modelScope: discover ? key : undefined, selectedModel, fastOption };
  }
  private checkedFastMode(entry: Conversation, input: unknown) {
    if (input === undefined) return;
    const option = this.composerModel(entry, this.selectedProvider(entry)).fastOption;
    if (!option || !input || typeof input !== 'object' || !('scope' in input) || input.scope !== option.scope ||
        !('provider' in input) || input.provider !== option.provider || !('model' in input) || input.model !== option.model)
      throw new Error('Fast mode changed. Check the account and model before sending.');
    return { provider: option.provider, model: option.model };
  }
  private selectedProvider(entry: Conversation, fallback?: Provider): Provider {
    return this.exclusive(entry)?.id ? 'codex' : entry.providerChoice ?? this.provider(entry, fallback);
  }
  private provider(entry: Conversation, fallback?: Provider): Provider {
    // A newly accepted handoff precedes its first provider session ID. The
    // checkout can still report the old session during that interval.
    let latestId = '', latestProvider: Provider | undefined;
    for (const run of entry.runs.values()) {
      if (run.requestId <= latestId) continue;
      let provider: Provider | undefined;
      for (let i = run.frames.length - 1; i >= 0; i--) {
        const frame = run.frames[i];
        if (typeof frame.sessionId === 'string') {
          provider = sessionProvider(frame.sessionId);
          if (provider) break;
        }
      }
      if (!provider && !run.terminated && run.handoff && run.frames.some(frame => frame.type === 'accepted')) provider = run.handoff.to;
      if (provider) { latestId = run.requestId; latestProvider = provider; }
    }
    return latestProvider ?? sessionProvider(entry.resume) ?? fallback ?? entry.workspace.provider;
  }
  private scope(entry: Conversation) {
    return { repoId: entry.workspace.repoId!, ...(entry.workspace.workerId ? { workerId: entry.workspace.workerId } : { checkout: true }) };
  }
  /** Model, command and MCP discovery name the checkout with `mode`; the request schema drops `checkout`. */
  private commandContext(entry: Conversation) {
    return { repoId: entry.workspace.repoId!, ...(entry.workspace.workerId
      ? { mode: 'worktree' as const, workerId: entry.workspace.workerId } : { mode: 'in-place' as const }) };
  }
  private async request(input: HarnessRequestInput, signal?: AbortSignal, retainControl?: true): Promise<HarnessResponse> {
    const client = this.connection.client, epoch = this.epoch;
    if (this.closed) throw new Error('The editor closed.');
    if (!client || !this.online) throw new Error('Your paired computer is offline. Your work has not been sent.');
    const options = retainControl ? { retainControl } : undefined;
    let response: HarnessResponse;
    try { response = await client.request(input, signal, options); }
    catch (error) {
      // A read can be repeated after a lost response. Never replay a mutation or
      // carry a retry across an account/computer change, disconnect, or app close.
      if (!(error instanceof RoomRequestTimeoutError) || !error.readOnly ||
        signal?.aborted || this.closed || epoch !== this.epoch || client !== this.connection.client || !this.online || !this.ready) throw error;
      response = await client.request({ ...input, id: uuidv7() }, signal, options);
    }
    if (epoch !== this.epoch || client !== this.connection.client) throw new Error('The connection changed. Reopen the conversation.');
    return response;
  }
  /** Creates a worktree that already has its role. Nothing is sent to an agent. */
  private async createRole(entry: Conversation, role: 'orchestrator' | 'worker') {
    if (!this.connection.view.presence?.runtime?.features.includes('worktree-roles'))
      throw new Error('Update Lucidity on your computer to create Orchestrators and Workers from the sidebar.');
    const { repoId } = entry.workspace;
    if (!repoId) throw new Error('Select a repository.');
    let orchestrationParent: WorkspaceCommand['orchestrationParent'];
    if (role === 'worker') {
      const parent = entry.orchestration;
      if (parent?.mode !== 'orchestrator' || parent.pending || entry.workspace.preparing || entry.workspace.preparationError || this.archiving.has(entry))
        throw new Error('Add a Worker to a ready Orchestrator.');
      const { workerId } = entry.workspace;
      orchestrationParent = workerId ? { workerId, revision: '0' } : { revision: entry.revision ?? '0' };
    }
    const parentId = entry.workspace.id;
    const key = JSON.stringify([repoId, role, orchestrationParent ? parentId : '', orchestrationParent?.revision ?? '']);
    const epoch = this.epoch;
    const workerId = this.uncertainRoles.get(key) ?? uuidv7();
    const forget = () => { if (this.uncertainRoles.get(key) === workerId) this.uncertainRoles.delete(key); };
    const command: WorkspaceCommand = { action: 'create-role', repoId, workerId,
      ...(orchestrationParent ? { orchestrationParent } : { orchestrationMode: 'orchestrator' }) };
    const from = this.activeId;
    const matchesRole = (saved: SavedWorkspace) => saved.orchestration?.some(mode =>
      mode.repoId === repoId && mode.workerId === workerId && !mode.pending &&
      (role === 'worker' ? mode.mode === 'worker' && mode.parentWorkerId === orchestrationParent?.workerId
        : mode.mode === 'orchestrator'));
    let observe!: (snapshot: SavedWorkspace) => void;
    const observed = new Promise<SavedWorkspace>(resolve => {
      observe = saved => {
        if (matchesRole(saved) && saved.workers.some(item => item.workerId === workerId && item.repoId === repoId && item.state === 'ready'))
          resolve(saved);
      };
    });
    this.creatingWorker = { workerId, from, observe };
    const waiting = new AbortController();
    let reading = false;
    // A lost reply and a lost push can leave the sidebar waiting for the full
    // mutation timeout. Read the durable row while the one create is pending.
    const check = setInterval(() => {
      if (reading || this.closed || !this.ready || epoch !== this.epoch || this.creatingWorker?.workerId !== workerId) return;
      reading = true;
      const signal = AbortSignal.any([waiting.signal, AbortSignal.timeout(ASK_AGAIN_MS)]);
      void this.command({ action: 'list', repoId }, signal).then(saved => {
        if (!signal.aborted && saved.workers.some(item => item.workerId === workerId)) this.applyList(saved);
      }).catch(() => {}).finally(() => { reading = false; });
    }, ASK_AGAIN_MS);
    try {
      let saved: SavedWorkspace;
      try {
        saved = await Promise.race([this.command(command, waiting.signal), observed]).finally(() => {
          clearInterval(check);
          waiting.abort();
        });
      } catch (error) {
        // A reply from a replaced account or computer must not be checked against the new one.
        if (epoch !== this.epoch || this.closed) throw error;
        // Until the computer answers, the same click must not become a second worktree.
        if (error instanceof RoomRequestTimeoutError && !error.readOnly) this.uncertainRoles.set(key, workerId);
        else forget();
        let found: SavedWorkspace | undefined;
        await this.settle(error, async () => {
          found = await this.command({ action: 'list', repoId });
          return found.workers.some(item => item.workerId === workerId && item.state !== 'creating');
        }, role === 'worker' ? 'The Worker wasn’t created. Try again.' : 'The Orchestrator wasn’t created. Try again.');
        saved = found!;
      }
      forget();
      this.applyList(saved);
      const worker = saved.workers.find(item => item.workerId === workerId);
      const created = worker && this.entries.get(this.workspaceId(worker.repoId, worker.workerId));
      const confirmed = created?.orchestration && (role === 'worker'
        ? created.orchestration.mode === 'worker' && this.workspaceId(repoId, created.orchestration.parentWorkerId) === parentId
        : created.orchestration.mode === 'orchestrator' && !created.orchestration.pending);
      if (!worker || !created || !confirmed) throw new Error('The computer did not confirm this worktree’s role. Refresh repositories before trying again.');
      if (this.activeId !== from) return;
      this.activeId = created.workspace.id; created.workspace.opened = true;
      await this.openCreatedConversation(created, worker);
    } finally { if (this.creatingWorker?.workerId === workerId) this.creatingWorker = undefined; }
  }
  private async openCreatedConversation(entry: Conversation, worker: WorkerWorkspace): Promise<void> {
    if (!worker.historyEmpty || entry.resume || entry.runs.size || entry.legacy?.length) {
      await this.history(entry);
      return;
    }
    // The create result already established the empty transcript. Hydrate any
    // newer activity and the standard conversation settings in the background.
    entry.loaded = true;
    this.background(this.refreshHistory(entry), entry);
  }
  /** Read a change back after its reply was lost; see settleLostReply. */
  private settle(error: unknown, landed: () => Promise<boolean>, failure: string): Promise<void> {
    const epoch = this.epoch;
    return settleLostReply(error, landed, failure, { retryMs: this.deliveryOptions.retryMs, stopped: () => this.closed || epoch !== this.epoch });
  }
  private async command(command: WorkspaceCommand, signal?: AbortSignal): Promise<SavedWorkspace> {
    const response = await this.request({ id: uuidv7(), kind: 'workspaces', command }, signal);
    if (response.kind !== 'workspaces') throw new Error('The computer returned an unexpected response.');
    return response.snapshot;
  }
  private async io(entry: Conversation, operation: WorkspaceIOOperation, signal?: AbortSignal): Promise<unknown> {
    if (!this.connection.view.presence?.runtime?.features.includes('workspace-io'))
      throw new Error('Update Lucidity on the paired computer to use editor, Git, and terminal tools.');
    const command = { ...this.scope(entry), operation };
    const computerId = this.connection.view.presence?.computer?.id;
    if (this.online && this.ready && computerId && WORKSPACE_IO_READ_ACTIONS.has(operation.action) && this.connection.readLocal) {
      const epoch = this.epoch, client = this.connection.client;
      const local = await this.connection.readLocal(computerId, command);
      signal?.throwIfAborted();
      if (epoch !== this.epoch || client !== this.connection.client || !this.ready)
        throw new Error('The connection changed. Reopen the file.');
      if (local) return local.result;
    }
    const response = await this.request({ id: uuidv7(), kind: 'workspace-io', command }, signal);
    if (response.kind !== 'workspace-io') throw new Error('The computer returned an unexpected editor response.');
    return response.result;
  }
  private recheckingOrdinary(entry: Conversation, account?: ExclusiveAccount) {
    return checkingAccountRoute(account) && this.accountRoutes.canSaveOrdinary(this.routeTarget(entry));
  }
  /** Keep the local outbox available through reconnects and focus checks.
   * Only a loaded conversation with no pending decision qualifies. */
  private canQueue(entry: Conversation, view = this.project(entry)): boolean {
    const account = this.exclusive(entry);
    if (this.ready && (!account || this.connection.view.presence?.readOnly !== false)) return false;
    if (account && !this.recheckingOrdinary(entry, account)) return false;
    return !this.closed && !!this.identity && this.matchesDeliveryIdentity(this.identity, this.ready) &&
      !!this.remembered?.includes('durable-delivery') && entry.loaded && this.changeable(entry) &&
      !entry.workspace.preparing && !this.archiving.has(entry) && !this.sending.has(entry) &&
      !entry.providerChoice && !view.reviewRequestId;
  }
  private requireControl(entry?: Conversation): void {
    if (!this.online) throw new Error('Your computer is unavailable. Your request has not been sent.');
    if (this.connection.view.presence?.readOnly !== false)
      throw new Error(CONTROL_UNAVAILABLE_MESSAGE);
    if (entry) this.requireWritableCheckout(entry);
  }
  /** Stop, steer, approvals and queue actions can reach the agent on this Mac. With the relay up,
   * a Desktop without control uses it, which takes control back. With it down, the agent decides. */
  private triesDirect(entry: Conversation) {
    return !!this.connection.hostWrites && (!this.ready || this.holdsControl) && this.coveredHere(entry);
  }
  /** The same, while the relay cannot carry them. */
  private actsHere(entry: Conversation) { return !this.ready && this.triesDirect(entry); }
  private requireActing(entry: Conversation): void {
    if (this.actsHere(entry)) this.requireWritableCheckout(entry);
    else this.requireControl(entry);
  }
  private async actHere(entry: Conversation, input: { id: string }) {
    const route = await this.connection.hostWrites?.route(this.sameMacTarget(entry)!, ACT_DIRECT).catch(() => undefined);
    const answer = route ? await route.act(input) : 'unjudged' as const;
    this.followDelay = FOLLOW.fast;
    this.followHere();
    return answer;
  }
  /** This Mac first. The relay carries it when the agent judged nothing. An unconfirmed
   * attempt is never sent again, and is checked the way a lost relay reply is. */
  private async act(entry: Conversation, input: HarnessRequestInput & { id: string }): Promise<HarnessResponse> {
    if (!this.triesDirect(entry)) return this.request(input);
    const answer = await this.actHere(entry, input);
    if (answer === 'unjudged') return this.request(input);
    if (answer === 'uncertain') throw new RoomRequestTimeoutError(input);
    return answer as unknown as HarnessResponse;
  }
  private requireWritableCheckout(entry: Conversation): void {
    if (this.archiving.has(entry)) throw new Error('This worktree is being archived.');
    if (!this.changeable(entry)) throw new Error('This checkout is unavailable for changes. Create a worktree or enable Main checkout coding on your computer.');
  }
  /** What the computer can do, remembered from before a dropped relay link. */
  private get features() { return this.connection.view.presence?.runtime?.features ?? this.remembered; }
  private get steeringAvailable(): boolean {
    const features = this.features;
    return !!(features?.includes('queue-control') && features.includes('steer'));
  }
  private mcpKey(entry: Conversation): string {
    return JSON.stringify([this.epoch, this.mcp.revision, entry.workspace.id, this.exclusive(entry)?.id ? 'codex' : this.provider(entry), entry.resume, entry.revision]);
  }
  private routeTarget(entry: Conversation): RouteTarget {
    const { id, repoId, workerId } = entry.workspace;
    return { id, repoId: repoId!, workerId, revision: workerId ? '0' : entry.revision, session: entry.resume };
  }
  private exclusive(entry: Conversation) {
    return this.accountRoutes.get(this.routeTarget(entry));
  }
  private requireAccount(entry: Conversation, localDraft = false) {
    const lock = this.exclusive(entry);
    if (localDraft && this.recheckingOrdinary(entry, lock)) return;
    if (lock?.state === 'repository-unknown') throw new Error('Wait for repository permissions to be checked. Your draft is kept.');
    if (lock?.state === 'conflict') throw new Error('This conversation cannot use the required account. Start a new conversation in a new worktree.');
    if (lock && (lock.state !== 'ready' || !this.ready))
      throw new Error('Verify the required account before sending. Your draft is kept.');
    return lock;
  }
  // Coalesce newly opened worktrees and history preloads. Never poll once per row.
  private scheduleRoutes() {
    if (!this.accountRoutes.locked || this.routeRead || this.routeTimer || this.closed || !this.ready) return;
    this.routeTimer = setTimeout(() => {
      this.routeTimer = undefined;
      void this.refreshAccounts('changed');
    }, 32);
  }
  private clearRouteRetry() {
    clearTimeout(this.routeRetryTimer);
    this.routeRetryTimer = undefined;
    this.routeRetryDue = false;
  }
  private scheduleRouteRetry() {
    if (this.routeRetryTimer) return;
    const wait = this.routeRetryDue ? 0 : Math.min(30_000, 2000 * 2 ** Math.min(this.routeFailures++, 4));
    this.routeRetryTimer = setTimeout(() => {
      this.routeRetryTimer = undefined;
      // The active read will rearm this deadline when it settles.
      this.routeRetryDue = !!this.routeRead;
      if (!this.routeRetryDue) void this.refreshAccounts(this.accountRoutes.needsRetry ? 'poll' : 'retry');
    }, wait);
    this.routeRetryTimer.unref?.();
  }
  private async refreshAccounts(mode: AccountRouteReadMode = 'reset') {
    if (this.closed || !this.ready || !this.knownFeatures?.includes('provider-accounts')) return;
    // Only a reset or reconnect can supersede a read. Recheck the latest targets
    // when it finishes so repeated workspace pushes cannot starve the composer.
    if (mode !== 'reset' && mode !== 'reconnect' && this.routeRead) return;
    clearTimeout(this.routeTimer);
    this.routeTimer = undefined;
    if (mode !== 'changed') this.clearRouteRetry();
    const routes = this.accountRoutes;
    const targets = [...this.entries.values()].map(entry => this.routeTarget(entry));
    // A superseded read must not keep asking.
    this.routeAbort?.abort();
    const { signal } = this.routeAbort = new AbortController();
    const reading = routes.refresh(targets, async command =>
      this.accountRoutesReply(await this.request({ id: uuidv7(), kind: 'provider-accounts', command }, signal)), mode);
    this.routeRead = reading;
    if (mode === 'reconnect') this.checkWaiting();
    if (mode === 'reset') this.publish();
    await reading;
    if (this.routeRead !== reading) return;
    this.routeRead = undefined;
    if (this.closed || !this.ready || routes !== this.accountRoutes) return;
    const pendingRepository = [...this.entries.values()].some(entry => entry.loaded && this.exclusive(entry)?.state === 'repository-unknown');
    if (routes.needsRetry || pendingRepository) {
      this.scheduleRouteRetry();
    } else {
      this.clearRouteRetry();
      this.routeFailures = 0;
    }
    if (routes.locked && [...this.entries.values()].some(entry => this.exclusive(entry)?.state === 'checking')) this.scheduleRoutes();
    this.sendChecked();
  }
  private accountRoutesReply(response: HarnessResponse) {
    if (response.kind !== 'provider-accounts') throw Error('Could not read account routes.');
    return response.accounts;
  }
  private get askAgainMs() { return this.deliveryOptions.askAgainMs ?? ASK_AGAIN_MS; }
  private awaitRoute(id: string) {
    this.held.add(id);
    this.checkWaiting();
  }
  private sendChecked() {
    for (const item of this.deliveries.values()) {
      const id = item.request.id;
      if (isShellDelivery(item) || this.deliveryBusy.has(id)) continue;
      if (this.held.delete(id) || !this.deliveryTimers.has(id)) this.scheduleDelivery(item, 0);
    }
    this.publish();
  }
  /** Conversations with a message waiting, and the one on screen, are read ahead of the rest.
   * The read is small and repeated while silent, so a lost reply costs seconds. */
  private checkWaiting() {
    if (this.urgentRead || this.urgentTimer || this.closed || !this.ready || !this.knownFeatures?.includes('provider-accounts')) return;
    const routes = this.accountRoutes;
    const ids = new Set([...this.deliveries.values()].filter(item => !item.error && !isShellDelivery(item)).map(item => item.workspaceId));
    if (this.activeId) ids.add(this.activeId);
    const targets = [...ids].flatMap(id => {
      const entry = this.entries.get(id), target = entry?.workspace.repoId ? this.routeTarget(entry) : undefined;
      return target && routes.awaits(target) ? [target] : [];
    });
    if (!targets.length) return;
    const controller = this.urgentRead = new AbortController();
    void routes.check(targets, async command => this.accountRoutesReply(await askAgain(
      signal => this.request({ id: uuidv7(), kind: 'provider-accounts', command }, signal), this.askAgainMs, controller.signal)))
      .then(complete => {
        if (this.urgentRead !== controller) return;
        this.urgentRead = undefined;
        this.urgentFailures = 0;
        if (complete) {
          this.routeAbort?.abort();
          this.routeRead = undefined;
          this.routeFailures = 0;
          this.clearRouteRetry();
        }
        this.sendChecked();
      }, () => {
        if (this.urgentRead !== controller) return;
        this.urgentRead = undefined;
        this.urgentTimer = setTimeout(() => { this.urgentTimer = undefined; this.checkWaiting(); },
          Math.min(30_000, this.askAgainMs * 2 ** Math.min(this.urgentFailures++, 5)));
        this.urgentTimer.unref?.();
      });
  }
  private stopRouteReads() {
    this.routeAbort?.abort();
    this.urgentRead?.abort();
    this.urgentRead = undefined;
    clearTimeout(this.urgentTimer);
    this.urgentTimer = undefined;
    this.urgentFailures = 0;
  }
  invalidateModelCatalogs(): void { this.modelCatalogs.clear(); this.usageRevision++; void this.refreshAccounts(); this.publish(); }
  async refresh(): Promise<void> {
    if (!this.ready) return;
    if (this.listing) return this.listing;
    clearTimeout(this.listRetry);
    const operation = this.loadList(); this.listing = operation;
    try { await operation; } finally { if (this.listing === operation) this.listing = undefined; }
  }
  private async loadList(): Promise<void> {
    const epoch = this.epoch;
    const generation = this.historyGeneration;
    const current = () => !this.closed && this.ready && epoch === this.epoch && generation === this.historyGeneration;
    let listed = false;
    try { await this.loadWorkspaceList(generation, current); listed = true; }
    finally {
      // With nothing listed yet, ending the restore would publish an empty list over the saved view.
      if (!listed && this.unlisted) { if (current()) this.retryList(); }
      else if (epoch === this.epoch && this.workspaceRestoreGeneration === generation) {
        this.workspaceRestoreGeneration = undefined;
        this.publish();
      }
    }
    this.listFailures = 0;
    if (!current()) return;
    await this.restoreDeliveries();
    try {
      if (this.activeId) await this.refreshHistory(this.entry(this.activeId));
    } finally {
      if (current()) {
        this.historyPreloadQueue = [...this.entries.values()].filter(entry => entry.workspace.opened);
        this.preloadHistory();
      }
    }
  }
  /** Connection events are not guaranteed to arrive again, so a failed first list is read again here. */
  private retryList(): void {
    clearTimeout(this.listRetry);
    const delay = Math.min(30_000, (this.deliveryOptions.retryMs ?? 2000) * 2 ** Math.min(this.listFailures++, 4));
    this.listRetry = setTimeout(() => { if (this.unlisted) this.background(this.refresh()); }, delay);
    this.listRetry.unref?.();
  }
  private async loadWorkspaceList(generation: number, current: () => boolean): Promise<void> {
    const [repos, config, saved] = await Promise.all([
      this.request({ id: uuidv7(), kind: 'repos' }), this.request({ id: uuidv7(), kind: 'getConfig' }),
      this.command({ action: 'list' }),
    ]);
    if (!current()) return;
    if (repos.kind !== 'repos' || config.kind !== 'config') throw new Error('Update Lucidity on your paired computer to list repositories and worktrees.');
    if (JSON.stringify(this.config) !== JSON.stringify(config.config)) this.mcp.clear();
    this.repos = repos.repos; this.config = config.config;
    // Older computers have no navigation metadata. Read history without opening
    // conversations or starting work; keep every repository available in Open.
    if (!saved.openedCheckouts) {
      const pending = [...this.repos];
      const opened: string[] = [];
      let incomplete = false;
      await Promise.all(Array.from({ length: Math.min(4, pending.length) }, async () => {
        for (let repo = pending.shift(); repo && current(); repo = pending.shift()) {
          try {
            const history = await this.command({ action: 'history', repoId: repo.id, checkout: true });
            if (history.runs?.length || history.legacyMessages?.length || history.checkout?.resume ||
              (history.checkout?.revision && history.checkout.revision !== '0')) opened.push(repo.id);
          } catch (error) {
            if (!current()) return;
            // A failed read is not evidence that this repository has no saved work.
            opened.push(repo.id);
            incomplete = true;
          }
        }
      }));
      if (!current()) return;
      saved.openedCheckouts = opened;
      if (incomplete) this.emit({ type: 'hostError', message: 'Some saved conversations could not be checked. Their repositories remain visible; open one to retry.' });
    }
    this.applyList(saved, generation);
  }
  private preloadHistory(): void {
    // The renderer can restore a different selected tab during the initial read.
    if (this.activeId && this.entries.get(this.activeId)?.loading) return;
    for (let remaining = this.historyPreloadQueue.length;
      remaining > 0 && this.ready && !this.closed && this.historyPreloads.size < 2; remaining--) {
      const entry = this.historyPreloadQueue.shift()!;
      if (this.entries.get(entry.workspace.id) !== entry || entry.workspace.id === this.activeId ||
          !entry.workspace.opened || entry.historyGeneration === this.historyGeneration || entry.workspace.preparing ||
          entry.workspace.preparationError || this.archiving.has(entry)) continue;
      if (entry.loading || this.historyPreloads.has(entry)) {
        // An older generation's read cannot satisfy reconnect catch-up.
        // Its completion drains this queue again.
        this.historyPreloadQueue.push(entry);
        continue;
      }
      this.historyPreloads.add(entry);
      // Background failures leave the conversation available for an explicit retry.
      void this.history(entry).catch(() => {}).finally(() => {
        this.historyPreloads.delete(entry);
        this.preloadHistory();
      });
    }
  }
  private workspaceId(repo: string, worker?: string): string {
    // Stable across desktop restarts, distinct across accounts, computers and modes.
    return `remote:${Buffer.from(JSON.stringify([this.identity, repo, worker ?? 'checkout'])).toString('base64url')}`;
  }
  private applyList(saved: SavedWorkspace, generation?: number): void {
    if (saved.scope && saved.scope.revision < this.listRevision) return;
    if (saved.scope) this.listRevision = saved.scope.revision;
    for (const [entry, attempt] of this.archiveAttempts) {
      if (saved.workers.some(worker => worker.repoId === entry.workspace.repoId &&
        worker.workerId === entry.workspace.workerId && worker.state === 'archived')) {
        attempt.confirmed = true; attempt.doctor?.close();
        this.archiveAttempts.delete(entry); this.archiving.delete(entry);
      }
    }
    const local = new Set<string>();
    for (const [id, entry] of this.entries) if (entry.local) { this.entries.delete(id); local.add(id); }
    const retained = new Set<string>();
    const checkoutRevisions = new Map(saved.checkoutRevisions?.map(({ repoId, revision }) => [repoId, revision]));
    const roles = new Map(saved.orchestration?.map(role => [this.workspaceId(role.repoId, role.workerId), role]));
    const operations = new Map((saved.operations ?? []).map(operation => [operation.workerId, operation]));
    const add = (repo: Repo, worker?: WorkerWorkspace) => {
      const id = this.workspaceId(repo.id, worker?.workerId); retained.add(id);
      const old = this.entries.get(id);
      const lifecycle = worker ? saved.operations ? operations.get(worker.workerId) : old?.workspace.lifecycle : undefined;
      const root = this.config?.repos.find((r) => r.id === repo.id)?.path ?? repo.id;
      const workspace: Workspace = { id, repoId: repo.id, workerId: worker?.workerId,
        name: worker?.title ?? 'Main', path: worker ? '' : root, repoPath: root,
        mode: worker ? 'worktree' : 'in-place', branch: worker?.branch ?? repo.branch ?? '',
        baseBranch: (worker?.baseRef ?? '').replace(/^(?:refs\/remotes\/)?origin\//, '').replace(/^refs\/heads\//, ''), baseSha: worker?.baseSha ?? '', isolated: !!worker,
        provider: sessionProvider(worker?.resume) ?? this.config?.codeProvider ?? 'claude', permissionMode: 'auto',
        model: '', effort: this.config?.codeEffort, runCommand: '', sessions: {}, messages: [], queue: [], queuePaused: false, status: 'idle',
        ...old?.workspace,
        repoHtmlUrl: repo.htmlUrl,
        preparing: !!worker && (worker.state === 'creating' || worker.setup === 'running'),
        preparationError: worker?.state === 'setup_failed' || worker?.setup === 'failed' ? worker.error : undefined,
        lifecycle,
        opened: !!worker || !!old?.workspace.opened || !!saved.openedCheckouts?.includes(repo.id),
        writable: worker ? worker.state === 'ready' && !worker.setup && lifecycle?.state !== 'running' : !!repo.allowInPlace,
      };
      if (saved.planRevisions) workspace.planRevision = saved.planRevisions.find(p => p.repoId === repo.id && p.workerId === worker?.workerId)?.revision ?? 0;
      workspace.branch = worker?.branch ?? repo.branch ?? workspace.branch;
      workspace.name = worker?.title ?? 'Main';
      workspace.shortName = worker?.shortName;
      const prepared = old?.workspace.preparing && !workspace.preparing && workspace.writable;
      if (old) { old.workspace = workspace; if (worker?.resume) old.resume = worker.resume; }
      else this.entries.set(id, { workspace, runs: new Map(), legacy: [], loaded: false, resume: worker?.resume,
        ...(this.connection.hostReads && !worker ? { revision: checkoutRevisions.get(repo.id) } : {}) });
      if (saved.scope?.repoIds.includes(repo.id) || roles.has(id)) this.entry(id).orchestration = roles.get(id);
      if (worker && this.creatingWorker?.workerId === worker.workerId && !this.creatingWorker.observe && this.activeId === this.creatingWorker.from) this.activeId = id;
      const revision = !worker && checkoutRevisions.get(repo.id);
      if (revision && old && revision !== old.revision) {
        this.resetHistory(old, revision);
        if (this.activeId === id) this.scheduleHistory(old);
      } else if (old && prepared && this.activeId === id) this.scheduleHistory(old);
    };
    for (const repo of this.repos) add(repo);
    for (const worker of saved.workers) {
      const repo = this.repos.find((r) => r.id === worker.repoId);
      if (repo && worker.state !== 'archived') add(repo, worker);
    }
    // A message still waiting from the offline view moves to the computer's own row.
    for (const item of this.deliveries.values()) if (local.has(item.workspaceId)) this.showDelivery(item);
    for (const post of saved.automationPosts ?? []) {
      const entry = this.entries.get(this.workspaceId(post.repoId, post.workerId));
      if (!entry || entry.automationPost === post.runId) continue;
      entry.automationPost = post.runId;
      if (entry.loaded && this.activeId === entry.workspace.id) this.scheduleHistory(entry);
    }
    // Scoped replies are authoritative only for the repositories they name.
    // Legacy replies without a scope can only remove explicitly archived worktrees.
    const archived = new Set(saved.workers.filter(worker => worker.state === 'archived')
      .map(worker => this.workspaceId(worker.repoId, worker.workerId)));
    const previous = this.activeId ? this.entries.get(this.activeId)?.workspace : undefined;
    for (const [id, entry] of this.entries) {
      if (archived.has(id) || (saved.scope?.repoIds.includes(entry.workspace.repoId!) && !retained.has(id))) {
        for (const runId of entry.runs.keys()) { this.connection.client?.unwatchTurn(runId); this.watches.delete(runId); this.runOwners.delete(runId); }
        this.historyRecovery.get(entry)?.close(); this.historyRecovery.delete(entry);
        this.queueRecovery.get(entry)?.cancel();
        this.entries.delete(id);
      }
    }
    if (!this.activeId || !this.entries.has(this.activeId)) {
      const main = previous ? [...this.entries.values()].find(entry => entry.workspace.repoId === previous.repoId && !entry.workspace.isolated) : undefined;
      if (main) main.workspace.opened = true;
      this.activeId = main?.workspace.id ?? [...this.entries.values()].find(entry => entry.workspace.opened)?.workspace.id;
      // The workspace push can arrive before the archive reply, including when
      // another device archives the selected worktree. Load the fallback here.
      if (previous && this.activeId) {
        const fallback = this.entry(this.activeId);
        this.background(this.refreshHistory(fallback), fallback);
      }
    }
    if (this.activeId && previous?.id !== this.activeId) { this.accountRoutes.invalidate(this.activeId); this.checkWaiting(); }
    this.scheduleRoutes();
    if (generation !== undefined) this.navigationGeneration = generation;
    this.publish();
    this.creatingWorker?.observe?.(saved);
  }
  private clearRecovery(): void {
    for (const read of this.historyRecovery.values()) read.close();
    this.historyRecovery.clear();
    for (const check of this.queueRecovery.values()) check.cancel();
  }
  /** Navigation and refresh timeouts are recoverable reads, including a lost
   * acknowledgement of opening a tab. Retry without repeating the open action. */
  private async refreshHistory(entry: Conversation, open = false): Promise<void> {
    const epoch = this.epoch, generation = this.historyGeneration;
    try {
      await this.history(entry, open);
      if (this.closed || epoch !== this.epoch || generation !== this.historyGeneration) return;
      this.historyRecovery.get(entry)?.close(); this.historyRecovery.delete(entry);
    } catch (error) {
      if (this.closed || epoch !== this.epoch || generation !== this.historyGeneration || this.entries.get(entry.workspace.id) !== entry) return;
      if (!(error instanceof RoomRequestTimeoutError)) throw error;
      if (!this.historyRecovery.has(entry)) {
        const read = new RecoveryRead(async () => {
          const generation = this.historyGeneration;
          try { await this.history(entry); }
          catch (error) {
            if (error instanceof RoomRequestTimeoutError) throw error;
            if (this.ready && epoch === this.epoch && generation === this.historyGeneration && this.entries.get(entry.workspace.id) === entry) {
              this.historyRecovery.delete(entry); this.background(Promise.reject(error), entry, true); this.publish();
              return true;
            }
            return false;
          }
          if (!this.ready || generation !== this.historyGeneration || entry.historyGeneration !== this.historyGeneration || this.entries.get(entry.workspace.id) !== entry) return false;
          this.historyRecovery.delete(entry); this.publish(); return true;
        }, () => !this.closed && epoch === this.epoch && this.ready && this.entries.get(entry.workspace.id) === entry,
        this.deliveryOptions.retryMs);
        this.historyRecovery.set(entry, read);
        void read.check();
      }
    } finally { this.publish(); }
  }
  private canReorderQueue(entry: Conversation, view: ReturnType<typeof conversationView>) {
    const { presence } = this.connection.view;
    const features = presence?.runtime?.features;
    if (!this.ready || !this.online || presence?.readOnly !== false || !features?.includes('queue-control') ||
        !features.includes('queue-reorder') || !entry.workspace.writable || entry.workspace.preparing || entry.changingMode ||
        !entry.loaded || entry.loading || entry.historyGeneration !== this.historyGeneration ||
        this.historyRecovery.has(entry) || this.archiving.has(entry) || this.sending.has(entry) ||
        this.queueControls.has(entry) || this.queueRecovery.has(entry) || view.reviewRequestId || view.queueBlocked ||
        view.queue.length < 2 || this.hasDelivery(entry) ||
        view.queue.some(row => this.receipts.has(row.id) || entry.runs.get(row.id)?.handoff)) return false;
    const expectedOrder = movableOrder(view.queue);
    // Probe a move to the end locally. This also checks the client's protocol
    // version and list size limit, even when the connected daemon is newer.
    return !!expectedOrder && HarnessRequestSchema.safeParse({ kind: 'queue-control', action: 'reorder',
      id: expectedOrder[0], targetId: expectedOrder[0], expectedOrder }).success;
  }
  private async reorderQueued(entry: Conversation, args: Record<string, unknown>) {
    this.requireAccount(entry);
    this.requireControl(entry);
    const view = this.project(entry);
    if (!this.canReorderQueue(entry, view)) throw new Error('Reconnect to an updated computer and wait for the queue to finish updating.');
    const { move, result } = validateMove(view.queue, args);
    const request = HarnessRequestSchema.safeParse({ id: uuidv7(), kind: 'queue-control', action: 'reorder', ...move });
    if (!request.success) throw new Error('Update Lucidity to reorder these messages.');
    // Do not append behind the old tail while a move is being confirmed.
    this.queueControls.add(entry);
    this.sending.add(entry);
    this.publish();
    try {
      const response = await this.request(request.data);
      await this.refreshHistory(entry);
      if (response.kind !== 'control' || !response.accepted)
        throw new Error(response.kind === 'control' && response.message || 'The computer did not accept the new queue order.');
    } catch (error) {
      await this.settle(error, async () => {
        await this.history(entry);
        return this.ready && this.entries.get(entry.workspace.id) === entry &&
          sameOrder(confirmedOrder(this.project(entry).queue), result);
      }, 'Could not confirm the new queue order. Check the queue before trying again.');
    } finally {
      this.queueControls.delete(entry);
      this.sending.delete(entry);
      this.publish();
    }
  }
  private async queueControl(entry: Conversation, input: Extract<HarnessRequestInput, { kind: 'queue-control' }>): Promise<HarnessResponse> {
    const epoch = this.epoch;
    try { return await this.act(entry, input as typeof input & { id: string }); }
    catch (error) {
      if (!(error instanceof RoomRequestTimeoutError) || input.action === 'draft' || this.closed || epoch !== this.epoch || this.entries.get(entry.workspace.id) !== entry) throw error;
      return new Promise((resolve, reject) => {
        const finish = (error?: Error) => {
          if (this.queueRecovery.get(entry) !== check) return;
          check.read.close(); this.queueRecovery.delete(entry); this.publish();
          if (error) reject(error); else resolve({ kind: 'control', requestId: input.id, accepted: true });
        };
        const confirmed = () => {
          if (this.closed || epoch !== this.epoch || !this.ready || this.entries.get(entry.workspace.id) !== entry) return false;
          const run = entry.runs.get(input.targetId);
          const terminal = run?.frames.find(frame => ['done', 'error', 'cancelled'].includes(String(frame.type)));
          const state = run?.frames.slice().reverse().find(frame => frame.type === 'queue_state');
          const batch = state?.batch as { mode?: unknown } | undefined;
          const matches = input.action === 'pause' || input.action === 'resume'
            ? state?.paused === (input.action === 'pause')
            : input.action.startsWith('batch-') ? batch?.mode === input.action.slice('batch-'.length)
            : terminal?.type === 'cancelled' && terminal.queueAction === input.action;
          if (matches) { finish(); return true; }
          if (terminal) {
            finish(new Error('The queued message changed before this update could be confirmed. Review the conversation before trying again.'));
            return true;
          }
          return false;
        };
        const check = { cancel: () => finish(new Error('The conversation changed before the queue update could be confirmed.')),
          read: new RecoveryRead(async () => {
            if (confirmed()) return true;
            // The live event or saved queue state is enough evidence even when
            // an optional settings read at the end of history fails.
            try { await this.history(entry); } catch { /* Keep reconciling without replay. */ }
            return confirmed();
          }, () => !this.closed && epoch === this.epoch && this.ready && this.entries.get(entry.workspace.id) === entry,
          this.deliveryOptions.retryMs) };
        this.queueRecovery.set(entry, check); this.publish(); void check.read.check();
      });
    }
  }
  private async history(entry: Conversation, open = false): Promise<void> {
    if (this.closed) return;
    if (!this.ready) return this.offlineHistory(entry);
    while (entry.loading) {
      const preloading = this.historyPreloads.has(entry);
      const generation = entry.loadingGeneration;
      try {
        await entry.loading;
        if (entry.historyGeneration === this.historyGeneration && (!open || preloading)) return;
      } catch (error) {
        if (generation === this.historyGeneration && (!open || !preloading)) throw error;
      }
    }
    if (!this.ready || this.closed) return;
    if (this.entries.get(entry.workspace.id) !== entry) return;
    const operation = this.loadHistory(entry, open).catch(error => {
      // A history read cannot be acted on after its workspace has been removed.
      // Keep mutation failures on their own request paths visible.
      if (this.entries.get(entry.workspace.id) === entry) throw error;
    });
    entry.loading = operation; entry.loadingGeneration = this.historyGeneration; this.publish();
    try { await operation; } finally {
      if (entry.loading === operation) entry.loading = undefined;
      this.publish(); this.preloadHistory();
    }
  }
  private async offlineHistory(entry: Conversation) {
    const reader = this.connection.hostReads;
    const identity = this.attachmentIdentity;
    const { repoId, workerId } = entry.workspace;
    const revision = workerId ? '0' : entry.revision;
    if (!reader || !identity || !repoId || revision === undefined || entry.workspace.preparing || this.archiving.has(entry)) return;
    const epoch = this.epoch, generation = this.historyGeneration;
    const result = await reader.read({ id: uuidv7(), kind: 'workspaces', command: {
      action: 'history', repoId, revision, ...(workerId ? { workerId } : { checkout: true }),
    } }, AbortSignal.timeout(3000));
    if (this.closed || this.ready || epoch !== this.epoch || generation !== this.historyGeneration ||
        this.attachmentIdentity !== identity || this.entries.get(entry.workspace.id) !== entry ||
        (!workerId && entry.revision !== revision)) return;
    if (result.status === 'unavailable') return;
    if (result.status !== 'ready' || result.response.kind !== 'workspaces' ||
        JSON.stringify([this.connection.view.account?.id, result.computerId]) !== identity) {
      if (entry.local) this.forgetLocal();
      throw Error('Local conversation access could not be verified. Reconnect to check access.');
    }
    const saved = result.response.snapshot;
    if (entry.local) entry.loaded = true;
    entry.legacy = saved.legacyMessages ?? [];
    // The saved reply is the newest page. Keeping its cursor shows that older turns are on the computer.
    this.olderHistory.observe(entry.workspace.id, saved, { action: 'history', ...this.scope(entry) },
      () => !this.ready && epoch === this.epoch && this.entries.get(entry.workspace.id) === entry,
      () => Promise.reject(new Error('Computer unavailable')), () => {});
    this.acceptHistoryRuns(entry, saved.runs ?? [], false);
    this.publish();
  }
  private async loadHistory(entry: Conversation, open: boolean): Promise<void> {
    const generation = this.historyGeneration;
    const signal = this.latestHistoryReads.signal;
    const current = () => !signal.aborted && !this.closed && this.ready &&
      generation === this.historyGeneration && this.entries.get(entry.workspace.id) === entry;
    const preferencesRevision = entry.preferencesRevision;
    const command = { action: 'history' as const, ...this.scope(entry), ...(open ? { open: true } : {}) };
    const requestedRevision = entry.revision;
    const relay = () => this.command(command, signal);
    const saved = await (this.connection.pairedLan?.history(command, requestedRevision, this.activeId === entry.workspace.id,
      relay, signal) ?? relay());
    if (!current() || (entry.revision !== requestedRevision && saved.checkout?.revision !== entry.revision)) return;
    if (saved.checkout && entry.revision !== undefined && saved.checkout.revision !== entry.revision)
      this.resetHistory(entry, saved.checkout.revision);
    entry.revision = saved.checkout?.revision;
    entry.resume = saved.checkout?.resume ?? saved.workers.find((w) => w.workerId === entry.workspace.workerId)?.resume ?? entry.resume;
    if (checkingAccountRoute(this.exclusive(entry))) this.scheduleRoutes();
    entry.legacy = saved.legacyMessages ?? [];
    const revision = entry.revision, client = this.connection.client;
    this.olderHistory.observe(entry.workspace.id, saved, command,
      () => current() && revision === entry.revision && client === this.connection.client,
      (command, signal) => this.command(command, signal), runs => this.acceptHistoryRuns(entry, runs));
    entry.loaded = true;
    entry.historyGeneration = generation;
    this.watchActive(); this.publish();
    if (!entry.workspace.preparing && !this.archiving.has(entry)) await this.readShell(entry);
    if (!current()) return;
    if (!entry.workspace.preparing && !this.archiving.has(entry) && this.connection.view.presence?.runtime?.features.includes('workspace-io')) {
      const info = await this.io(entry, { action: 'info' }, signal) as { path: string; runCommand: string };
      if (!current()) return;
      entry.workspace.path = info.path; entry.workspace.runCommand = info.runCommand;
    }
    const provider = this.selectedProvider(entry, saved.continuationProvider);
    const preferences = await this.command({ action: 'model-settings', ...this.scope(entry), provider }, signal);
    if (!current()) return;
    if (preferencesRevision === entry.preferencesRevision && provider === this.selectedProvider(entry, saved.continuationProvider)) {
      entry.workspace.provider = provider;
      if (preferences.modelPreferences) {
        entry.workspace.model = preferences.modelPreferences.model; entry.workspace.effort = preferences.modelPreferences.effort;
      } else {
        const saved = sessionPreferences(entry.resume);
        const retained = saved?.provider === provider ? saved : undefined;
        entry.workspace.model = provider === this.config?.codeProvider ? this.config.codeModel : retained?.model ?? '';
        entry.workspace.effort = provider === this.config?.codeProvider ? this.config.codeEffort : retained?.effort ?? 'auto';
      }
    }
  }
  private resetHistory(entry: Conversation, revision: string) {
    for (const id of entry.runs.keys()) {
      this.runOwners.delete(id); this.connection.client?.unwatchTurn(id); this.watches.delete(id);
    }
    this.olderHistory.remove(entry.workspace.id);
    entry.runs.clear(); entry.historyOrder = undefined; entry.appliedHistory = undefined; entry.legacy = []; entry.shell = []; entry.resume = undefined;
    entry.loaded = false;
    entry.historyGeneration = undefined;
    entry.revision = revision;
  }

  private async searchConversation(entry: Conversation, args: Requests['conversationSearch']['input']) {
    const search = ConversationSearchRequestSchema.parse(args.search);
    const { token, revision } = args;
    const epoch = this.epoch, generation = this.historyGeneration;
    const current = () => this.ready && !this.closed && this.epoch === epoch && this.historyGeneration === generation &&
      this.entries.get(entry.workspace.id) === entry && this.activeId === entry.workspace.id && entry.loaded &&
      (entry.revision ?? '0') === revision;
    if (typeof token !== 'string' || !token || token.length > 100 || !current())
      throw new Error('This conversation changed. Reopen Find and try again.');
    if (!this.connection.view.presence?.runtime?.features.includes('conversation-search'))
      throw new Error('Update the paired computer to search saved history.');
    if ((search.kind === 'occurrence' || search.kind === 'scan-newer') &&
      !this.connection.view.presence.runtime.features.includes(CONVERSATION_OCCURRENCE_SEARCH))
      throw new Error('Update the paired computer to navigate saved matches.');
    this.searchRead?.controller.abort();
    const read = { token, current, controller: new AbortController() };
    this.searchRead = read;
    try {
      const saved = await this.command({ action: 'conversation-search', ...this.scope(entry), revision, conversationSearch: search },
        read.controller.signal);
      read.controller.signal.throwIfAborted();
      if (!current()) throw new Error('This conversation changed. Reopen Find and try again.');
      const result = ConversationSearchResultSchema.parse(saved.conversationSearch);
      if (result.revision !== revision || result.kind !== search.kind) throw new Error('The search response no longer matches this conversation.');
      if (result.kind === 'context' && search.kind === 'context' && result.turnId !== search.turnId)
        throw new Error('The search response belongs to a different turn.');
      if (result.kind === 'occurrence' && search.kind === 'occurrence' &&
        (result.turnId !== search.turnId || result.index >= result.total ||
          result.index !== (search.index === 'last' ? result.total - 1 : search.index)))
        throw new Error('The search response belongs to a different occurrence.');
      return result.kind === 'scan' || result.kind === 'scan-newer' ? { ...result, hits: result.hits.filter(id => !entry.runs.has(id)) } : result;
    } finally {
      if (this.searchRead === read) this.searchRead = undefined;
    }
  }

  private acceptHistoryRuns(entry: Conversation, runs: WorkspaceRun[], confirm = true) {
    if (!runs.length) return;
    entry.historyOrder = mergeHistoryOrder(entry.historyOrder ?? [], runs.filter(run => !run.linkedCompletion).map(run => run.requestId));
    const seen = entry.appliedHistory ??= new WeakSet();
    for (const run of runs) {
      if (seen.has(run)) continue;
      seen.add(run);
      entry.runs.set(run.requestId, mergeRun(entry.runs.get(run.requestId), run)); this.runOwners.set(run.requestId, entry);
      if (confirm && run.frames.some(frame => Number(frame.seq) > 0)) {
        this.confirmDelivery(run.requestId); this.finishReceipt(run.requestId);
      }
    }
  }
  private watchActive(): void {
    const wanted = new Set<string>();
    if (this.activeId) for (const run of this.entry(this.activeId).runs.values()) {
      if (run.terminated) continue;
      const pending = this.deliveries.get(run.requestId);
      if (pending && !isShellDelivery(pending) && pending.frozen) continue;
      wanted.add(run.requestId);
      if (!this.watches.has(run.requestId) && wanted.size <= 64) {
        this.watches.add(run.requestId);
        this.connection.client?.watchTurn(run.requestId, this.contiguousSeq(run));
      }
    }
    for (const id of this.watches) if (!wanted.has(id)) { this.connection.client?.unwatchTurn(id); this.watches.delete(id); }
    this.followHere();
  }
  private contiguousSeq(run: WorkspaceRun): number {
    let cursor = 0;
    for (const frame of run.frames) { if (frame.seq !== cursor + 1) break; cursor++; }
    return cursor;
  }
  private scheduleHistory(entry: Conversation): void {
    if (this.refreshes.has(entry.workspace.id)) return;
    this.refreshes.set(entry.workspace.id, setTimeout(() => {
      this.refreshes.delete(entry.workspace.id);
      if (this.entries.get(entry.workspace.id) === entry && this.online) this.background(this.refreshHistory(entry), entry);
    }, 100));
  }
  private receive(event: RoomClientEvent): void {
    if (event.type === 'connection') {
      if (!event.connected) for (const id of this.receipts.keys()) this.finishReceipt(id, new Error('Connection interrupted before confirmation. Check saved history before sending again.'));
      this.reconcile(); return;
    }
    if (event.type === 'history-required') {
      const entry = this.runOwners.get(event.requestId); this.watches.delete(event.requestId);
      if (entry) this.scheduleHistory(entry); return;
    }
    this.frame(event.frame);
  }
  private frame(frame: RoomFrame): void {
    if (frame.kind === 'repos' && typeof frame.requestId !== 'string' && this.ready) {
      const pending = this.listing;
      this.background(pending ? pending.catch(() => {}).then(() => this.refresh()) : this.refresh());
      return;
    }
    if (frame.kind === 'control' && frame.accepted && frame.historyScope) {
      const parsed = ControlResponseSchema.safeParse(frame);
      const scope = parsed.success ? parsed.data.historyScope : undefined;
      if (scope && (scope.workerId || scope.mode === 'in-place')) {
        const entry = this.entries.get(this.workspaceId(scope.repoId, scope.workerId));
        if (entry) this.scheduleHistory(entry);
      }
    }
    if (frame.kind === 'workspace-update' && frame.computerId === this.connection.view.presence?.computer?.id) {
      const parsed = WorkspaceSnapshotSchema.safeParse(frame.snapshot);
      if (parsed.success && this.config) this.applyList(parsed.data);
      return;
    }
    const id = typeof frame.requestId === 'string' ? frame.requestId : undefined;
    if (!id) return;
    const delivery = this.deliveries.get(id);
    if (delivery) {
      if (frame.type === 'accepted' || Number(frame.seq) > 0) this.confirmDelivery(id);
      else if (frame.type === 'error') {
        if (!isShellDelivery(delivery) && delivery.frozen) return;
        // A pull can race initial delivery. Missing output is not a rejection of the saved message.
        if ((!isShellDelivery(delivery) && (delivery.waitForReconnect || delivery.retainControl) && frame.code === 'interaction_changed') ||
            frame.message === 'This turn is no longer available to resume.' ||
            unconfirmedCodeError(typeof frame.code === 'string' ? frame.code : undefined) === 'waiting' ||
            frame.message === 'This device is observing. Choose Use here before controlling AI work.') { this.scheduleDelivery(this.deliveries.get(id)!); return; }
        this.failDelivery(this.deliveries.get(id)!, String(frame.message ?? 'Could not send this message.'));
        return;
      }
    }
    if (frame.type === 'accepted' || Number(frame.seq) > 0) {
      if (!this.deliveries.has(id) && this.codeTrace.count(id, 'transport_attempt'))
        this.codeTrace.first(id, 'acceptance_observed');
      this.finishReceipt(id);
    }
    if (frame.type === 'error') this.finishReceipt(id, new Error(String(frame.message ?? 'The turn was rejected.')));
    let entry = this.runOwners.get(id);
    if (!entry && frame.type === 'accepted' && frame.scope && typeof frame.scope === 'object') {
      const scope = frame.scope as Record<string, unknown>;
      if (scope.kind !== 'code' || typeof scope.repoId !== 'string' || (!scope.workerId && scope.mode !== 'in-place')) return;
      entry = this.entries.get(this.workspaceId(scope.repoId, typeof scope.workerId === 'string' ? scope.workerId : undefined));
      if (entry) { entry.workspace.opened = true; this.runOwners.set(id, entry); this.scheduleHistory(entry); }
    }
    if (!entry || !Number.isSafeInteger(frame.seq) || Number(frame.seq) < 1) return;
    if (frame.type === 'delta' && typeof frame.text === 'string' && frame.text.length &&
      (this.codeTrace.count(id, 'transport_attempt') || this.codeTrace.count(id, 'acceptance_observed')))
      this.codeTrace.first(id, 'desktop_first_delta');
    const run = mergeRun(entry.runs.get(id), { requestId: id, prompt: '', frames: [frame], terminated: false });
    entry.runs.set(id, run);
    if (typeof frame.sessionId === 'string' && entry.resume !== frame.sessionId) {
      entry.resume = frame.sessionId;
      this.scheduleRoutes();
    }
    if (run.terminated) {
      this.stops.get(id)?.finish();
      this.connection.client?.unwatchTurn(id); this.watches.delete(id); this.scheduleHistory(entry);
    }
    this.publish();
  }
  private stopTurn(entry: Conversation, targetId: string): Promise<void> {
    const pending = this.stops.get(targetId);
    if (pending) return pending.promise;
    let resolve!: () => void, reject!: (error: Error) => void;
    const promise = new Promise<void>((yes, no) => { resolve = yes; reject = no; });
    const started = Date.now();
    const request = { id: uuidv7(), kind: 'cancel' as const, targetId };
    const finish = (error?: Error) => {
      if (!this.stops.delete(targetId)) return;
      clearInterval(timer);
      if (error) reject(error); else resolve();
      this.publish();
    };
    const send = () => {
      if (entry.runs.get(targetId)?.terminated) { finish(); return; }
      if (Date.now() - started >= 15_000) {
        finish(new Error('Stop has not been confirmed. The agent may still be stopping. Try again.')); return;
      }
      const failed = (error: unknown) => finish(error instanceof Error ? error : new Error(String(error)));
      const relay = () => { this.requireControl(entry); this.connection.client!.send(request); };
      try {
        this.requireActing(entry);
        if (!this.triesDirect(entry)) return relay();
        // Stopping the same turn twice is harmless, so the next tick can try again.
        void this.actHere(entry, request).then(answer => {
          if (answer === 'unjudged') relay();
          else if (answer !== 'uncertain' && !answer.accepted) failed(String(answer.message ?? 'The computer did not accept this action.'));
        }).catch(failed);
      } catch (error) { failed(error); }
    };
    // Retry only this turn. A lost cancellation or terminal frame must never stop its successor.
    const timer = setInterval(send, 1000);
    this.stops.set(targetId, { entry, promise, finish });
    this.publish(); send();
    return promise;
  }
  private finishReceipt(id: string, error?: Error): void {
    const receipt = this.receipts.get(id); if (!receipt) return;
    this.receipts.delete(id); clearTimeout(receipt.timer);
    if (error) receipt.reject(error); else receipt.resolve();
  }
  private async prepareProvider(entry: Conversation): Promise<void> {
    const runtime = this.connection.view.presence?.runtime;
    if (!runtime) return;
    const selected = entry.providerChoice ?? this.provider(entry);
    // Session-free continuations also pass the daemon's default-provider gate.
    const usingLoadouts = runtime.features.includes('model-loadouts');
    if (usingLoadouts && !entry.providerChoice && !entry.resume) return;
    const providers = new Set(usingLoadouts ? [selected] : [selected, entry.providerChoice ?? runtime.defaults.code]);
    for (const provider of providers) {
      const availability = () => computerAvailability(this.connection.view.presence, 'online', 'code', provider);
      if (availability().state !== 'provider') continue;
      const check = computerAvailability(this.connection.view.presence, 'online', 'models', provider);
      if (!check.canSend) throw new Error(`${check.title}. ${check.detail}`);
      const response = await this.request({ id: uuidv7(), kind: 'models', provider, context: this.commandContext(entry), sessionId: entry.resume });
      this.requireControl(entry);
      if (!this.ready || !entry.loaded || this.entries.get(entry.workspace.id) !== entry)
        throw new Error('The connection changed. Reopen the conversation.');
      if (response.kind !== 'models' || response.provider !== provider) throw new Error('The computer could not check provider sign-in. Your draft is kept.');
      // Model discovery checks sign-in on the daemon. Its reply can arrive before
      // the relay's asynchronous presence update, so do not reuse stale health.
    }
  }
  private async send(entry: Conversation, text: string, imageInput?: unknown, fileInput?: unknown, replyInput?: unknown, uploadedInput?: unknown, fastInput?: unknown): Promise<string> {
    const submitReceived = this.codeTrace.now();
    const queue = this.canQueue(entry);
    this.requireAccount(entry, queue);
    if (entry.changingMode) throw new Error('Wait for the mode change before sending.');
    // Online, one message waits for its receipt at a time. Away, they stack up in order.
    if (this.sending.has(entry) || (!queue && this.sendBlocked(entry))) throw new Error('This message is still being sent.');
    this.sending.add(entry); this.publish();
    try { return await this.sendTurn(entry, queue, text, imageInput, fileInput, replyInput, uploadedInput, fastInput, submitReceived); }
    finally { this.sending.delete(entry); this.publish(); }
  }
  private async sendTurn(entry: Conversation, queue: boolean, text: string, imageInput?: unknown, fileInput?: unknown, replyInput?: unknown, uploadedInput?: unknown, fastInput?: unknown, submitReceived?: number): Promise<string> {
    if (!queue) {
      this.requireControl(entry);
      if (!this.ready || !entry.loaded) throw new Error('Wait for the saved conversation to reconnect before sending.');
    }
    const supports = (feature: string) =>
      !!(queue ? this.remembered : this.connection.view.presence?.runtime?.features)?.includes(feature);
    const replyTo = CodeRequestSchema.shape.replyTo.parse(replyInput);
    // With the relay away, the agent on this Mac checks the tagged message when the turn runs.
    const directReply = !!replyTo && queue && !this.ready && this.coveredHere(entry) && !!this.remembered?.includes('message-replies');
    if (replyTo) {
      if (queue && !directReply) throw new Error('Tagged messages need your computer. Remove the tag, or send when it is back.');
      if (!directReply) this.requireMessageReplies();
      if (text.trim().startsWith('/')) throw new Error('Remove the tagged message before running a command.');
      if (!directReply) {
        const result = await this.command({ action: 'message-source', ...this.scope(entry), source: replyTo });
        if (result.sourceResult?.status !== 'available') throw new Error('The original message changed or is no longer available. Tag that message again.');
      }
    }
    const parsed = CodeRequestSchema.shape.images.safeParse(imageInput);
    if (!parsed.success) throw new Error('Attach up to 6 supported images, each within the image size limit.');
    const images = parsed.data?.length ? parsed.data : undefined;
    const documents = CodeRequestSchema.shape.files.safeParse(fileInput);
    if (!documents.success) throw new Error('Attach up to 6 files, each up to 10 MB, with valid filenames.');
    const files = documents.data?.length ? documents.data : undefined;
    const uploadedDocuments = UploadedDocumentSchema.array().max(6).optional().parse(uploadedInput);
    if ((images?.length ?? 0) + (files?.length ?? 0) + (uploadedDocuments?.length ?? 0) > 6) throw new Error('Attach up to 6 files and images per message.');
    if (uploadedDocuments?.length) {
      if (!supports('file-upload')) throw new Error('Update Lucidity on your computer to send large files.');
      if (!queue) {
        await this.documentUploads.verify(uploadedDocuments);
        this.requireControl(entry);
      }
    }
    if (files && !supports('file-attachments'))
      throw new Error('Update Lucidity on your paired computer to send documents.');
    const hasFiles = !!files || !!uploadedDocuments?.length;
    if (hasFiles && text.trim().startsWith('/')) throw new Error('Send documents with a normal message, not a slash command.');
    const imageOnly = !text.trim() && !!images && !hasFiles;
    if (!text.trim() && hasFiles) text = 'Please read the attached files.';
    if (imageOnly) text = 'Please look at the attached images.';
    if (!text.trim() || text.length > 8000) throw new Error('Write a message of up to 8,000 characters.');
    // Ordinary turns use the live conversation and the daemon's canonical session.
    // Only an explicit provider handoff needs a fresh transcript before sending.
    if (entry.providerChoice) {
      await this.history(entry);
      this.requireControl(entry);
      if (!this.ready || !entry.loaded || this.entries.get(entry.workspace.id) !== entry)
        throw new Error('The connection changed. Reopen the conversation.');
    }
    if (!queue) {
      if (!this.requireAccount(entry)) await this.prepareProvider(entry);
      this.requireControl(entry);
      if (!this.ready || !entry.loaded || this.entries.get(entry.workspace.id) !== entry)
        throw new Error('The connection changed. Reopen the conversation.');
    }
    const view = this.project(entry);
    const interrupted = view.reviewRequestId;
    const recovery = interrupted ? (await this.command({ action: 'inspect-run', ...this.scope(entry), requestId: interrupted })).review : undefined;
    if (interrupted) {
      this.requireControl(entry);
      if (!this.ready || !entry.loaded || this.entries.get(entry.workspace.id) !== entry)
        throw new Error('The connection changed. Your message has not been sent.');
      if (!recovery || recovery.requestId !== interrupted) throw new Error('Could not load the interrupted run. Try sending again.');
      if (recovery.continuedAt) {
        await this.history(entry);
        throw new Error('This conversation already continued on another device. Check the latest reply before sending.');
      }
      if (text.trim().startsWith('/')) throw new Error('Send a normal message to resume after the interruption, then use commands.');
    }
    const id = recovery?.continuationId ?? uuidv7();
    const tail = !view.queueBlocked && confirmedOrder(view.queue)?.at(-1);
    const previous = tail ? entry.runs.get(tail) : [...entry.runs.values()].filter((run) => !run.terminated &&
      typeof run.frames.slice().reverse().find(frame => frame.type === 'queue_state')?.blockedBy !== 'string').sort(compareConversationRuns).at(-1);
    const from = this.provider(entry);
    const lock = this.requireAccount(entry, queue);
    const provider = lock ? 'codex' : entry.providerChoice;
    // Switching providers is explicit. Normal continuation leaves session selection
    // to the daemon, including messages queued from another device.
    const transcript = view.messages.map((m) => `${m.role}:\n${m.text}`).join('\n\n').slice(-100_000);
    const handoff = !lock && provider && provider !== from && transcript ? { from, transcript } : undefined;
    if (handoff && previous) throw new Error('Wait for the current queue to finish before switching providers.');
    const durableImages = !!images && supports('durable-delivery') && supports('image-uploads');
    if (!queue && !durableImages && images?.length && supports('chat-attachments')) {
      await this.imageUploads.prepare(images);
      this.requireControl(entry);
      if (!this.imageUploads.ready(images)) throw new Error('Wait for the images to finish uploading.');
    }
    if (replyTo && !directReply) {
      this.requireMessageReplies();
      this.requireControl(entry);
      if (this.entries.get(entry.workspace.id) !== entry) throw new Error('The connection changed. Reopen the conversation.');
    }
    const uploadedImages = !queue && images && supports('image-uploads') ? this.imageUploads.ready(images) : undefined;
    if (this.requireAccount(entry, queue)?.id !== lock?.id) throw new Error('The required account changed. Check it before sending.');
    const fastMode = parseAgentCommand(text) ? undefined : this.checkedFastMode(entry, fastInput);
    const request: HarnessRequestInput = { id, kind: 'code', stream: true, repoId: entry.workspace.repoId!,
      ...(fastMode ? { fastMode } : {}),
      workerId: entry.workspace.workerId, mode: entry.workspace.mode, prompt: text, images: uploadedImages ? undefined : images, uploadedImages, files,
      uploadedFiles: uploadedDocuments?.map(file => file.fileId), imageOnly, replyTo, queue: true,
      expectedBranch: entry.workspace.isolated ? undefined : entry.workspace.branch || undefined,
      ...(supports('durable-delivery') ? { expectedConversationRevision: entry.revision ?? '0' } : {}),
      afterRequestId: recovery ? undefined : previous?.requestId, ...(provider ? { provider, handoff } : {}),
      ...(recovery ? { recoveryOf: interrupted, recoveryReviewId: recovery.reviewId } : {}) };
    const trace = submitReceived !== undefined && isOrdinaryCodeTraceRequest(request);
    if (trace) this.codeTrace.first(id, 'submit_received', submitReceived);
    const submittedWhileIdle = !queue && (!!recovery || (!previous && view.queue.length === 0 && !view.queuePaused));
    const wire = supports('durable-delivery') ? CodeRequestSchema.parse(request) : undefined;
    const providerForWrites = this.connection.verifiedCodeWrites;
    let frozen: ReturnType<typeof freezeCodeSend> | undefined;
    if (wire && !queue && providerForWrites && !lock && isVerifiedWorktreeText(wire)) {
      const scope = this.verifiedWriteScope(providerForWrites);
      if (!scope) throw new Error('The verified connection changed. Your draft is kept.');
      frozen = freezeCodeSend(scope, wire, codeDigest);
    }
    entry.runs.set(id, { requestId: id, prompt: text, replyTo, images, imageCount: images?.length, imageOnly, frames: [], terminated: false, submittedWhileIdle, localDraft: true,
      ...(hasFiles ? { files, uploadedDocuments, fileNames: [...(files?.map(file => file.name) ?? []), ...(uploadedDocuments?.map(file => file.name) ?? [])] } : {}),
      ...(handoff && provider ? { handoff: { from, to: provider } } : {}) });
    this.runOwners.set(id, entry);
    if (wire) {
      const delivery: Delivery = { identity: this.identity!, workspaceId: entry.workspace.id, revision: entry.revision ?? '0',
        request: wire, frozen, submittedWhileIdle, uploadedDocuments, ...(uploadedImages ? { previewImages: images } : {}),
        ...(!frozen && (queue || (durableImages && !uploadedImages)) ? { unsent: true, needsImageUpload: durableImages } : {}) };
      if (queue && (this.ready || !this.directRoute(delivery, entry))) delivery.waitForReconnect = true;
      if (!queue && delivery.needsImageUpload) this.foregroundImageSaves.set(delivery, this.attachmentReconnect);
      this.savingDeliveries.add(id); this.deliveries.set(id, delivery); if (!recovery) this.firstSends.add(id); this.publish();
      try {
        if (trace) this.codeTrace.first(id, 'outbox_save_start');
        await this.deliveryStore.put(delivery);
        if (trace) this.codeTrace.first(id, 'outbox_saved');
      } catch {
        this.deliveries.delete(id); this.firstSends.delete(id); entry.runs.delete(id); this.runOwners.delete(id);
        throw new Error('Could not save this message on your device. Your draft is kept.');
      } finally { this.savingDeliveries.delete(id); }
      if (this.identity !== delivery.identity || this.entries.get(entry.workspace.id) !== entry || this.closed) throw new Error('Connection changed. Check saved delivery before sending again.');
      this.deliveries.set(id, delivery); this.publish();
      void this.deliver(delivery);
      return id;
    }
    const receipt = new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.finishReceipt(id, new Error('Your computer has not confirmed this message yet. Reconnect to recover its status.')), 30_000);
      this.receipts.set(id, { resolve, reject, timer });
    });
    this.publish();
    try {
      this.connection.client!.watchTurn(id, 0, false); this.watches.add(id);
      this.sendCodeRequest(request);
    } catch (error) { this.finishReceipt(id, error instanceof Error ? error : new Error(String(error))); }
    try {
      await receipt; entry.providerChoice = undefined;
      if (interrupted && entry.runs.has(interrupted))
        entry.runs.set(interrupted, { ...entry.runs.get(interrupted)!, reviewedContinuationId: id });
    }
    catch (error) {
      if (!entry.runs.get(id)?.frames.length) { entry.runs.delete(id); this.runOwners.delete(id); this.connection.client?.unwatchTurn(id); this.watches.delete(id); }
      throw error;
    } finally { this.publish(); }
    return id;
  }
  async call(method: string, input?: unknown): Promise<unknown> {
    if (method === 'cancelConversationSearch') {
      const token = (input as Requests['cancelConversationSearch']['input'] | undefined)?.token;
      if (this.searchRead && this.searchRead.token === token) this.searchRead.controller.abort();
      return;
    }
    if (method === 'publishDesktopNavigation') {
      const scope = this.desktopNavigationScope;
      const payload = input as Requests['publishDesktopNavigation']['input'] | undefined;
      if (!scope || scope.accountId !== payload?.accountId || scope.computerId !== payload.computerId ||
          scope.connection !== payload.connection) return;
      const desktopNavigation = DesktopNavigationSchema.parse(payload);
      // Do not replay a delayed sidebar publish over a more recent open or close.
      await this.connection.client?.request({ id: uuidv7(), kind: 'workspaces', command: { action: 'list', desktopNavigation } });
      return;
    }
    if (method === 'readAccountUsage') return this.readAccountUsage(input as Requests['readAccountUsage']['input']);
    if (method === 'readUsage') return this.readUsage(input as Requests['readUsage']['input']);
    if (method === 'automationJobs') {
      const presence = this.connection.view.presence;
      const availability = computerAvailability(presence, this.online ? 'online' : 'offline', 'getAutomations');
      if (!availability.canSend) throw new Error(availability.title);
      const response = await this.request({ id: uuidv7(), kind: 'getAutomations', limit: 20 });
      if (response.kind !== 'automations') throw new Error('Could not load automations from your computer.');
      return automationJobRows(response.snapshot);
    }
    if (method === 'automationPlan') {
      const { jobId } = input as Requests['automationPlan']['input'];
      const read = async (query: { jobId?: string; runId?: string; limit?: number }) => {
        const response = await this.request({ id: uuidv7(), kind: 'getAutomations', ...query });
        if (response.kind !== 'automations') throw new Error('Could not load this automation from your computer.');
        return response.snapshot;
      };
      const snapshot = await read({ jobId, limit: 10 });
      const job = snapshot.jobs.find(entry => entry.id === jobId);
      if (!job) throw new Error('This automation no longer exists.');
      // A list shortens results, and the verdict sits at the end of the latest one.
      const latest = snapshot.runs.findIndex(run => run.status !== 'skipped');
      const runs = [...snapshot.runs];
      if (latest >= 0) runs[latest] = (await read({ runId: runs[latest]!.id })).runs[0] ?? runs[latest]!;
      return { job, runs };
    }
    if (method === 'automationChats') {
      return [...this.entries.values()].flatMap(({ workspace }) => {
        const repo = this.repos.find(entry => entry.id === workspace.repoId);
        if (!repo) return [];
        return [{ repoId: repo.id, ...(workspace.workerId ? { workerId: workspace.workerId } : {}),
          name: `${repo.id.split(/[\\/]/).filter(Boolean).at(-1) ?? repo.id}: ${workspace.name}` }];
      });
    }
    if (method === 'automationSetChat') {
      const { jobId, chat } = input as Requests['automationSetChat']['input'];
      const current = await this.request({ id: uuidv7(), kind: 'getAutomations', jobId, limit: 1 });
      const job = current.kind === 'automations' ? current.snapshot.jobs.find(entry => entry.id === jobId) : undefined;
      if (!job) throw new Error('This automation no longer exists.');
      const { chat: _previous, ...rest } = job.plan ?? { data: [] };
      const plan = AutomationPlanInputSchema.safeParse({ ...rest, ...(chat ? { chat } : {}) });
      // A plan with nothing left in it is removed. Anything unreadable is left alone.
      const empty = !chat && !rest.script && !rest.data.length && !rest.until && !rest.maxRuns &&
        !rest.triggers?.length && !rest.actions?.length;
      if (!plan.success && !empty) throw new Error('Update Lucidity to change this automation.');
      const response = await this.request({ id: uuidv7(), kind: 'automation',
        command: { action: 'plan', jobId, plan: plan.success ? plan.data : null } });
      if (response.kind !== 'automations') throw new Error('Your computer did not save the chat.');
      return;
    }
    if (method === 'automationApprove') {
      const { jobId, hash, enable } = input as { jobId: string; hash: string; enable: boolean };
      const response = await this.request({ id: uuidv7(), kind: 'automation', command: { action: 'approve-plan', jobId, hash, enable } });
      if (response.kind !== 'automations') throw new Error('Your computer did not confirm the approval.');
      return;
    }
    if (method === 'notificationHealth') {
      if (!this.ready) return { available: false };
      // Repos passes the daemon's work-admission gate; presence/socket liveness does not.
      // No mutation, summary generation or queued action is replayed by this probe.
      try {
        const response = await this.request({ id: uuidv7(), kind: 'repos' });
        return { available: response.kind === 'repos' };
      } catch (error) {
        const code = error && typeof error === 'object' && 'code' in error ? String(error.code) : undefined;
        if (computerIssue(error, code) === 'computer-update') return { available: false, issue: 'daemon_updating' };
        throw error;
      }
    }
    if (method === 'snapshot') return this.snapshot;
    if (method === 'chooseRepository') { await Promise.all([this.refresh(), this.refreshAccounts()]); return this.snapshot; }
    const args = (input ?? {}) as Record<string, unknown>;
    if (method === 'cloneRepository') {
      if (!this.ready) throw new Error('Wait for your computer to reconnect.');
      if (!this.connection.view.presence?.runtime?.features.includes('clone-repository'))
        throw new Error('Update Lucidity on your computer to clone repositories from here.');
      const plan = args.plan === true;
      if (!plan) this.requireControl();
      const source = String(args.source ?? ''), root = typeof args.root === 'string' ? { root: args.root } : {};
      let response: HarnessResponse;
      try { response = await this.request({ id: uuidv7(), kind: 'clone-repository', source, ...root, ...(plan ? { plan: true } : {}) }); }
      catch (error) {
        // A long clone can outlast the reply; the repository appearing is the answer.
        let landed: HarnessResponse | undefined;
        await this.settle(error, async () => {
          const preview = await this.request({ id: uuidv7(), kind: 'clone-repository', source, ...root, plan: true });
          if (preview.kind !== 'clone-repository' || !preview.plan.repoId) return false;
          await this.refresh();
          if (!this.snapshot.workspaces.some(workspace => workspace.repoId === preview.plan.repoId)) return false;
          landed = { ...preview, cloned: true };
          return true;
        }, 'The repository wasn’t cloned. Try again.');
        response = landed!;
      }
      if (response.kind !== 'clone-repository') throw new Error('The computer returned an unexpected clone response.');
      if (!response.cloned) return { plan: response.plan };
      await this.refresh();
      const main = this.snapshot.workspaces.find(workspace => workspace.repoId === response.plan.repoId && !workspace.isolated);
      return { plan: response.plan, cloned: true, ...(main ? { workspaceId: main.id } : {}) };
    }
    if (method === 'announcementTargets') {
      if (!this.ready) throw new Error('Wait for your computer to reconnect.');
      if (!Array.isArray(args.workspaceIds) || args.workspaceIds.length > 100 || args.workspaceIds.some(id => typeof id !== 'string'))
        throw new Error('Select up to 100 conversations.');
      const entries = [...new Set(args.workspaceIds)].map(id => this.entry(id));
      const epoch = this.epoch;
      const errors: Record<string, string> = {};
      for (let offset = 0; offset < entries.length; offset += 4) {
        await Promise.all(entries.slice(offset, offset + 4).map(async entry => {
          try { await this.history(entry); }
          catch (cause) { errors[entry.workspace.id] = cause instanceof Error ? cause.message : String(cause); }
        }));
        if (epoch !== this.epoch || !this.ready) throw new Error('The connection changed. Reopen announcements.');
      }
      return { workspaces: this.snapshot.workspaces.filter(workspace => entries.some(entry => entry.workspace.id === workspace.id) &&
        (errors[workspace.id] || workspace.messages.some(message => message.role === 'user') || workspace.queue.length)), errors };
    }
    const entry = this.entry(args.workspaceId);
    if (method === 'conversationSearch') return this.searchConversation(entry, args as Requests['conversationSearch']['input']);
    if (method === 'sendAnnouncement') {
      if (typeof args.text !== 'string' || !args.text.trim() || args.text.length > 6000 || /^[!/]/.test(args.text.trim()))
        throw new Error('Write a normal message of up to 6,000 characters, without a command prefix.');
      this.requireControl(entry);
      await this.history(entry);
      if (!entry.runs.size && !entry.legacy?.some(message => message.role === 'user'))
        throw new Error('Start this conversation before sending announcements.');
      const requestId = await this.send(entry, args.text.trim());
      return { requestId };
    }
    if (method === 'activate') {
      if (this.activeId !== entry.workspace.id) {
        this.accountRoutes.invalidate(entry.workspace.id);
        this.scheduleRoutes();
      }
      this.creatingWorker = undefined; this.activeId = entry.workspace.id; entry.workspace.opened = true;
      if (this.ready || !this.connection.hostReads) this.watchActive();
      this.publish(); await this.refreshHistory(entry, true);
    }
    else if (method === 'prepareImages') {
      if (this.ready && this.connection.view.presence?.readOnly === false && this.connection.view.presence.runtime?.features.includes('image-uploads'))
        await this.imageUploads.prepare(CodeRequestSchema.shape.images.parse(args.images) ?? []);
      return;
    }
    else if (method === 'stageDocument') {
      this.requireWritableCheckout(entry);
      if (!this.knownFeatures?.includes('file-upload'))
        throw new Error('Connect to an updated computer to attach files.');
      return this.documentUploads.stage(args.command as import('./documentTypes.js').DocumentStageCommand);
    }
    else if (method === 'olderHistory') {
      await this.olderHistory.load(entry.workspace.id, () => this.publish());
      if (this.ready && !this.closed && this.activeId === entry.workspace.id) this.watchActive();
    }
    else if (method === 'discardDelivery' || method === 'retryDelivery') {
      const id = String(args.id), delivery = this.deliveries.get(id);
      const unsent = method === 'discardDelivery' && !!delivery && !isShellDelivery(delivery) && !!delivery.unsent;
      if (!delivery || (!delivery.error && !unsent) || delivery.workspaceId !== entry.workspace.id ||
        this.savingDeliveries.has(id) || (!unsent && this.deliveryBusy.has(id)))
        throw new Error('This saved message is no longer waiting for attention.');
      const retry = method === 'retryDelivery' ? { ...delivery, error: undefined } : undefined;
      // A retry needs the relay, unless the agent on this Mac can take it now.
      const direct = !!retry && !isShellDelivery(retry) && !retry.waitForReconnect && !retry.retainControl &&
        !this.ready && !!this.directRoute(retry, entry);
      if (retry && !direct) this.requireControl(entry);
      if (retry && !direct && !isShellDelivery(retry)) {
        const account = this.requireAccount(entry);
        if (retry.waitForReconnect && account) throw new Error(accountDeliveryError(account));
      }
      // Invalidate an in-flight upload before waiting on disk. It cannot dispatch a removed message.
      this.savingDeliveries.add(id);
      try {
        if (retry) await this.deliveryStore.put(retry);
        else {
          if (!isShellDelivery(delivery)) await this.relink(delivery);
          await this.deliveryStore.remove(delivery.identity, id);
        }
        if (this.closed || this.deliveries.get(id) !== delivery) return this.snapshot;
        if (retry) {
          // An explicit retry reconciles the original receipt before attempting another Code send.
          if (!isShellDelivery(retry)) this.firstSends.delete(id);
          this.deliveries.set(id, retry);
        } else {
          this.deliveries.delete(id); this.firstSends.delete(id);
          this.deliveryChecks.delete(id); this.relayOnly.delete(id);
          clearTimeout(this.deliveryTimers.get(id)); this.deliveryTimers.delete(id);
          if (!entry.runs.get(id)?.frames.length) {
            entry.runs.delete(id); this.runOwners.delete(id);
            this.connection.client?.unwatchTurn(id); this.watches.delete(id);
          }
          if (!isShellDelivery(delivery) && this.ready) this.scheduleHistory(entry);
        }
        this.publish();
      } finally {
        this.savingDeliveries.delete(id);
        if (this.deliveries.get(id) === delivery) this.scheduleDelivery(delivery);
      }
      if (retry) await this.deliver(retry);
    }
    else if (method === 'shellStart') await this.startShell(entry, args.command);
    else if (method === 'shellStop') {
      this.requireControl();
      if (!this.shellAvailable) throw new Error('Update Lucidity on your paired computer to stop shell commands.');
      const command = WorkspaceIOCommandSchema.parse({ ...this.scope(entry), operation: { action: 'shellStop', id: args.id } });
      await this.io(entry, command.operation);
      await entry.shellLoading;
      await this.readShell(entry);
    }
    else if (method === 'updateWorktreePlan') {
      this.requireControl(entry);
      const result = await this.command({ action: 'plan-update', ...this.scope(entry),
        planUpdate: args.update as Requests['updateWorktreePlan']['input']['update'] });
      if (!result.plan) throw new Error('Plans are unavailable on this computer.');
      return result.plan;
    }
    else if (method === 'conversationOverview') {
      this.requireControl();
      const result = await this.command({ action: 'overview', ...this.scope(entry), retry: args.retry === true });
      if (!result.overviewState) throw new Error('Conversation summaries are unavailable on this computer.');
      return result.overviewState;
    }
    else if (method === 'messageSource') {
      this.requireMessageReplies();
      const result = await this.command({ action: 'message-source', ...this.scope(entry),
        messageId: typeof args.messageId === 'string' ? args.messageId : undefined,
        source: args.source as Requests['messageSource']['input']['source'] });
      if (!result.sourceResult) throw new Error('This original message is unavailable.');
      return result.sourceResult;
    }
    else if (method === 'overviewSource') {
      const result = await this.command({ action: 'overview-source', ...this.scope(entry),
        source: args.source as Requests['overviewSource']['input']['source'] });
      if (!result.sourceResult) throw new Error('This original message is unavailable.');
      return result.sourceResult;
    }
    else if (method === 'pastedText') {
      const index = Number(args.index), offset = Number(args.offset ?? 0), limit = Number(args.limit ?? 2000);
      if (!Number.isInteger(index) || index < 0 || index > 5 || !Number.isInteger(offset) || offset < 0 ||
          !Number.isInteger(limit) || limit < 1 || limit > 32_000) throw new Error('Invalid pasted text range.');
      const file = entry.runs.get(String(args.requestId))?.files?.[index];
      if (file?.mediaType === 'text/plain' && /^Pasted text \(\d+ characters\)\.txt$/.test(file.name)) {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(Buffer.from(file.dataBase64, 'base64'));
        if (offset > text.length) throw new Error('Invalid pasted text range.');
        const end = Math.min(text.length, offset + limit);
        return { text: text.slice(offset, end), ...(end < text.length ? { nextOffset: end } : {}) };
      }
      if (!this.connection.view.presence?.runtime?.features.includes('pasted-text-previews'))
        throw new Error('Update the paired computer to preview saved pasted text.');
      const result = await this.command({ action: 'pasted-text', ...this.scope(entry), requestId: String(args.requestId),
        fileIndex: Number(args.index), textOffset: args.offset === undefined ? undefined : Number(args.offset),
        textLimit: args.limit === undefined ? undefined : Number(args.limit) });
      if (!result.pastedText) throw new Error('Update the paired computer to preview saved pasted text.');
      return result.pastedText;
    }
    else if (method === 'readChatAttachment') {
      const command = AttachmentReadCommandSchema.parse(args.command);
      this.assertChatAttachmentOwner(entry.workspace.id, command.requestId);
      const computerId = this.connection.view.presence?.computer?.id, epoch = this.epoch;
      if (!this.ready) throw new ChatImageConnectionError();
      try {
        if (computerId) {
          const local = await this.connection.readLocalAttachment?.(computerId, command);
          if (epoch !== this.epoch) throw new Error('The connection changed. Reopen the attachment.');
          if (!this.ready) throw new ChatImageConnectionError();
          if (local) return AttachmentReadResultSchema.parse(local);
        }
        const response = await this.request({ id: uuidv7(), kind: 'attachment-read', command });
        if (response.kind !== 'attachment-read') throw new Error('Unexpected attachment response.');
        return AttachmentReadResultSchema.parse(response.result);
      } catch (error) {
        const issue = computerIssue(error, error instanceof RoomRequestError ? error.code : undefined);
        if (epoch === this.epoch && (!this.ready || error instanceof RoomRequestTimeoutError ||
          issue === 'computer-update' || issue === 'computer-offline' ||
          (error instanceof Error && /^Connection (interrupted|timed out)\.$/.test(error.message))))
          throw new ChatImageConnectionError(error);
        throw error;
      }
    }
    else if (method === 'messageImage') {
      const result = await this.command({ action: 'message-image', ...this.scope(entry), requestId: String(args.requestId),
        steeringId: typeof args.steeringId === 'string' ? args.steeringId : undefined, imageIndex: Number(args.index) });
      if (!result.messageImage) throw new Error('This image is unavailable.');
      return result.messageImage;
    }
    else if (method === 'send') {
      if (typeof args.text !== 'string') throw new Error('Write a message.');
      const id = await this.send(entry, args.text, args.images, args.files, args.replyTo, args.uploadedFiles, args.fastMode);
      if (this.codeTrace.count(id, 'submit_received')) {
        this.publish();
        return { ...this.snapshot, tracedRequestId: id };
      }
    }
    else if (method === 'renameWorkspace') {
      this.requireControl();
      if (!entry.workspace.isolated) throw new Error('Main keeps its name.');
      if (typeof args.title !== 'string') throw new Error('Enter a worktree name.');
      const title = args.title;
      try { this.applyList(await this.command({ action: 'rename', ...this.scope(entry), title })); }
      catch (error) {
        await this.settle(error, async () => {
          const saved = await this.command({ action: 'list', repoId: entry.workspace.repoId });
          this.applyList(saved);
          return saved.workers.some(worker => worker.workerId === entry.workspace.workerId && worker.title === title.trim());
        }, 'The worktree wasn’t renamed. Try again.');
      }
    }
    else if (method === 'refreshWorkspaceName') {
      this.requireControl();
      if (!entry.workspace.isolated || !entry.workspace.workerId) throw new Error('Main keeps its name.');
      try { this.applyList(await this.command({ action: 'refresh-title', ...this.scope(entry) })); }
      catch (error) {
        // A suggested name is cosmetic: show whatever the computer has now.
        await this.settle(error, async () => { this.applyList(await this.command({ action: 'list', repoId: entry.workspace.repoId })); return true; },
          'Couldn’t refresh the worktree name. Try again.');
      }
    }
    else if (method === 'archiveWorkspace') {
      this.requireControl();
      if (this.hasDelivery(entry)) throw new Error('Wait for your message to reach the computer before archiving.');
      if (!this.ready) throw new Error('Wait for your computer to reconnect before archiving.');
      if (!entry.workspace.isolated || !entry.workspace.workerId) throw new Error('Main cannot be archived.');
      if (this.archiving.has(entry)) throw new Error('This worktree is already being archived.');
      const epoch = this.epoch;
      const attempt: { confirmed: boolean; doctor?: ArchiveDoctor } = { confirmed: false };
      this.archiveAttempts.set(entry, attempt);
      this.archiving.add(entry); this.publish();
      try {
        const saved = await this.command({ action: 'archive', ...this.scope(entry) });
        if (!saved.workers.some(worker => worker.repoId === entry.workspace.repoId && worker.workerId === entry.workspace.workerId && worker.state === 'archived'))
          throw new Error('The computer did not confirm the archive. Refresh repositories before trying again.');
        this.applyList(saved);
      } catch (error) {
        if (!this.closed && epoch === this.epoch && !attempt.confirmed) {
          if (!(error instanceof RoomRequestTimeoutError)) throw error;
          attempt.doctor = new ArchiveDoctor(async () => {
            const saved = await this.command({ action: 'list', repoId: entry.workspace.repoId });
            if (!this.closed && epoch === this.epoch && this.archiveAttempts.get(entry) === attempt) this.applyList(saved);
          }, () => !this.closed && epoch === this.epoch && this.ready, () => this.publish());
          void attempt.doctor.check();
        }
      } finally {
        if (!attempt.doctor) { this.archiveAttempts.delete(entry); this.archiving.delete(entry); }
        this.publish();
      }
    }
    else if (method === 'newTask' && (args.role === 'orchestrator' || args.role === 'worker')) {
      this.requireControl();
      if (this.creatingWorker) throw new Error('A worktree is already being created.');
      await this.createRole(entry, args.role);
    }
    else if (method === 'newTask') {
      this.requireControl();
      if (this.creatingWorker) throw new Error('A worktree is already being created.');
      const successor = args.asOrchestrator === true;
      if (successor && (!this.canChangeOrchestration(entry) || entry.orchestration?.mode !== 'orchestrator' || entry.orchestration.pending))
        throw new Error('Start a successor from an idle Orchestrator.');
      if (successor) this.requireAccount(entry);
      const source = successor ? this.snapshot.workspaces.find(row => row.id === entry.workspace.id) : undefined;
      const workerId = uuidv7();
      this.creatingWorker = { workerId, from: this.activeId };
      try {
        let saved: SavedWorkspace;
        try { saved = await this.command({ action: 'create', repoId: entry.workspace.repoId, workerId }); }
        catch (error) {
          let found: SavedWorkspace | undefined;
          await this.settle(error, async () => {
            found = await this.command({ action: 'list', repoId: entry.workspace.repoId });
            return found.workers.some(item => item.workerId === workerId);
          }, 'The worktree wasn’t created. Try again.');
          saved = found!;
        }
        this.applyList(saved); const worker = saved.workers.find((item) => item.workerId === workerId);
        if (!worker) throw new Error('The computer did not confirm this worktree. Refresh repositories before trying again.');
        const id = this.workspaceId(worker.repoId, worker.workerId);
        if (source) {
          const target = this.entry(id);
          if (worker.state !== 'ready' || worker.setup || target.resume)
            throw new Error('The worktree was created. Finish setup before selecting Orchestrator.');
          this.requireControl(target);
          const preferences = WorkspaceModelPreferencesSchema.parse({ provider: source.provider,
            model: source.model || 'default', effort: source.effort || 'auto' });
          const scope = { repoId: worker.repoId, workerId };
          try {
            await this.command({ action: 'save-model-settings', ...scope, provider: source.provider, modelPreferences: preferences });
            this.requireControl(target);
            const promoted = await this.command({ action: 'set-orchestration-mode', ...scope, revision: '0', orchestrationMode: 'orchestrator' });
            this.applyList(promoted);
            if (target.orchestration?.mode !== 'orchestrator' || target.orchestration.pending)
              throw new Error('No confirmed Orchestrator role.');
            target.providerChoice = source.provider !== this.provider(target) ? source.provider : undefined;
            target.workspace = { ...target.workspace, ...preferences };
          } catch {
            throw new Error('Worktree created. Check its model and role before handing over. The original conversation is still available.');
          }
        }
        if (this.activeId === id) await this.openCreatedConversation(this.entry(id), worker);
      } finally { if (this.creatingWorker?.workerId === workerId) this.creatingWorker = undefined; }
    } else if (method === 'providerMcpStatus') {
      const provider = this.exclusive(entry)?.id ? 'codex' : this.provider(entry);
      return this.mcp.load(this.mcpKey(entry), async () => {
        if (!this.ready) throw new Error('Reconnect to your computer to check MCP connections.');
        if (!this.connection.view.presence?.runtime?.features.includes('mcp-status'))
          throw new Error('Update Lucidity on your computer to view MCP connections.');
        const response = await this.request({ id: uuidv7(), kind: 'mcp-status', provider, context: this.commandContext(entry) });
        if (response.kind !== 'mcp-status' || response.provider !== provider)
          throw new Error('Could not check MCP connections for this agent. Try again.');
        return response.servers;
      }, args.refresh === true);
    } else if (method === 'providerModels') {
      const provider = args.provider as Provider;
      const lock = this.exclusive(entry);
      if (lock && provider !== 'codex') throw new Error('This repository requires Codex.');
      const { key, sessionId } = this.catalogContext(entry, provider);
      const models = await this.modelCatalogs.load(key, async () => {
        const response = await this.request({ id: uuidv7(), kind: 'models', provider, context: this.commandContext(entry), sessionId });
        if (response.kind !== 'models' || response.provider !== provider) throw new Error('The computer returned models for a different agent. Retry loading models.');
        if (!response.models.length) throw new Error('No models are available for this agent. Reload models or choose another agent.');
        return response.models;
      }, args.refresh === true ? 0 : MODEL_CATALOG_MAX_AGE).catch(error => {
        this.modelCatalogs.delete(key);
        this.publish();
        throw error;
      });
      this.publish();
      return models;
    } else if (method === 'workspaceSettings') {
      const epoch = this.epoch;
      if (!entry.workspace.preparing && !this.archiving.has(entry)) await this.history(entry);
      const workspace = this.snapshot.workspaces.find(item => item.id === entry.workspace.id);
      if (!workspace || this.epoch !== epoch) throw new Error('This workspace changed. Reopen its settings.');
      return workspace;
    } else if (method === 'setOrchestrationMode') {
      this.requireControl(entry);
      const mode = args.mode;
      if (mode !== 'direct' && mode !== 'orchestrator') throw new Error('Select Orchestrator or Agent.');
      if (entry.orchestration?.mode === 'worker' && mode !== 'orchestrator')
        throw new Error('An idle worker can only be promoted to Orchestrator.');
      if (!this.canChangeOrchestration(entry))
        throw new Error('Mode changes require an idle, connected conversation.');
      const epoch = this.epoch;
      entry.changingMode = true;
      this.publish();
      try {
        const scope = this.scope(entry);
        const apply = (saved: SavedWorkspace) => {
          if (epoch !== this.epoch || this.entries.get(entry.workspace.id) !== entry) return false;
          this.applyList(saved);
          return entry.orchestration?.mode === mode && !entry.orchestration.pending;
        };
        let saved: SavedWorkspace | undefined;
        try {
          saved = await this.command({ action: 'set-orchestration-mode', ...scope,
            revision: entry.revision ?? '0', orchestrationMode: mode });
        } catch (error) {
          await this.settle(error, async () => apply(await this.command({ action: 'list', repoId: scope.repoId })),
            'Could not confirm the conversation mode. Refresh before trying again.');
        }
        if (saved && !apply(saved)) throw new Error('The conversation changed. Check its mode before sending.');
      } finally { entry.changingMode = false; this.publish(); }
    } else if (method === 'settings') {
      this.requireControl(entry);
      const values = args as unknown as Requests['settings']['input'];
      if (values.permissionMode !== 'auto') throw new Error('The paired computer uses automatic approval review.');
      const preferences = WorkspaceModelPreferencesSchema.parse({ provider: values.provider, model: values.model, effort: values.effort });
      if (this.exclusive(entry) && preferences.provider !== 'codex') throw new Error('This repository requires Codex.');
      try { await this.command({ action: 'save-model-settings', ...this.scope(entry), provider: preferences.provider, modelPreferences: preferences }); }
      catch (error) {
        await this.settle(error, async () => {
          const saved = (await this.command({ action: 'model-settings', ...this.scope(entry), provider: preferences.provider })).modelPreferences;
          return saved?.model === preferences.model && saved.effort === preferences.effort;
        }, 'The settings weren’t saved. Try again.');
      }
      entry.preferencesRevision = (entry.preferencesRevision ?? 0) + 1;
      if (preferences.provider !== this.provider(entry)) entry.providerChoice = preferences.provider;
      else entry.providerChoice = undefined;
      entry.workspace = { ...entry.workspace, ...preferences };
      if (values.runCommand !== entry.workspace.runCommand) {
        await this.io(entry, { action: 'runSettings', command: values.runCommand });
        entry.workspace.runCommand = values.runCommand;
      }
    } else if (method === 'steer') {
      this.requireActing(entry);
      const queueIfUnavailable = !this.requireAccount(entry) && args.queueIfUnavailable === true;
      if ((args.files !== undefined && (!Array.isArray(args.files) || args.files.length)) || (args.uploadedFiles !== undefined && (!Array.isArray(args.uploadedFiles) || args.uploadedFiles.length)))
        throw new Error('Documents cannot be sent into a running turn. Press Enter to queue this message with its files.');
      const view = this.project(entry);
      let text = typeof args.text === 'string' ? args.text.trim() : '';
      const parsed = CodeRequestSchema.shape.images.safeParse(args.images);
      if (!parsed.success) throw new Error('Attach up to 6 supported images, each within the image size limit.');
      const images = parsed.data?.length ? parsed.data : undefined;
      if (!(this.ready || this.actsHere(entry)) || !this.features?.includes('steer'))
        throw new Error('Steering is unavailable on your paired computer.');
      if (images && !this.features?.includes('steer-images'))
        throw new Error('Update Lucidity on your paired computer to send images to a running turn. Press Enter to queue them meanwhile.');
      if (!view.activeId || view.reviewRequestId) {
        if (queueIfUnavailable) return this.call('send', args);
        throw new Error('There is no running turn to steer. Press Enter to send a new message.');
      }
      const imageOnly = !text && !!images;
      if (imageOnly) text = 'Please look at the attached images.';
      if (!text || text.length > 8000) throw new Error('Write a message of up to 8,000 characters.');
      if (this.queueControls.has(entry)) throw new Error('Wait for the current message action to finish.');
      let uploadedImages: string[] | undefined;
      if (images && this.ready && this.connection.view.presence?.runtime?.features.includes('chat-attachments')) {
        await this.imageUploads.prepare(images);
        this.requireControl(entry);
        uploadedImages = this.imageUploads.ready(images);
        if (!uploadedImages) throw new Error('Wait for the images to finish uploading.');
        if (this.project(entry).activeId !== view.activeId) {
          if (queueIfUnavailable) return this.call('send', args);
          throw new Error('The running turn changed. Send the message again.');
        }
      }
      if (this.queueControls.has(entry)) throw new Error('Wait for the current message action to finish.');
      this.requireAccount(entry);
      const confirmsUnavailable = this.connection.view.presence?.runtime?.features.includes('steer-unavailable-receipt');
      const id = uuidv7(), targetId = view.activeId;
      const instruction = { id, prompt: text, images, imageCount: images?.length, imageOnly,
        afterSeq: Number(entry.runs.get(targetId)?.frames.at(-1)?.seq ?? 0) };
      entry.pendingSteering = { targetId, instruction };
      this.queueControls.add(entry);
      this.publish();
      let queueRejected = false, confirming = false;
      try {
        const response = await this.act(entry, { id, kind: 'steer', targetId, prompt: text, imageOnly, ...(uploadedImages ? { uploadedImages } : images ? { images } : {}) });
        // Older daemons also hide uncertain RPC failures behind the generic message.
        // Only an opted-in daemon's unavailable receipt permits a new delivery.
        // A timeout or lost response could mean the correction was already applied.
        if (queueIfUnavailable && confirmsUnavailable && response.kind === 'control' && !response.accepted &&
            response.message === 'This turn cannot accept a correction now. Queue a new message instead.') {
          queueRejected = !entry.runs.get(targetId)?.steering?.some(item => item.id === id);
        } else if (response.kind !== 'control' || !response.accepted) {
          throw new Error(response.kind === 'control' ? response.message ?? 'This turn cannot accept a correction now.' : 'Unexpected steering response.');
        } else {
          const run = entry.runs.get(targetId)!;
          const saved = run.steering?.find(item => item.id === id);
          entry.runs.set(targetId, mergeRun(run, { ...run, steering: [{ ...instruction,
            afterSeq: Number(run.frames.slice().reverse().find(frame => !['done', 'error', 'cancelled'].includes(String(frame.type)))?.seq ?? 0), ...saved }] }));
        }
      } catch (error) {
        // A concurrent history read can confirm delivery even if its control reply was lost.
        // A lost reply may still have been applied, so check history quietly instead of warning.
        if (error instanceof RoomRequestTimeoutError) confirming = true;
        else if (!entry.runs.get(targetId)?.steering?.some(item => item.id === id)) throw error;
      } finally {
        if (confirming && entry.pendingSteering) entry.pendingSteering.confirming = true;
        else entry.pendingSteering = undefined;
        this.queueControls.delete(entry); this.publish();
      }
      if (confirming) this.background(this.confirmSteering(entry, targetId, id), entry, true);
      if (queueRejected) return this.call('send', args);
    } else if (method === 'stop') {
      this.requireActing(entry); const view = this.project(entry);
      const targetId = view.activeId;
      if (!targetId) throw new Error('No running turn. Remove a queued message to cancel it.');
      await this.stopTurn(entry, targetId);
    } else if (method === 'approve') {
      this.requireActing(entry);
      const view = this.project(entry);
      if (!view.activeId || !view.approvals.some((a) => a.id === args.approvalId)) throw new Error('This approval is no longer pending.');
      const approvalId = String(args.approvalId);
      let response: HarnessResponse;
      try { response = await this.act(entry, { id: uuidv7(), kind: 'permission', targetId: view.activeId, approvalId, decision: args.allow === true ? 'allow' : 'deny' }); }
      catch (error) {
        await this.settle(error, async () => { await this.history(entry); return !this.project(entry).approvals.some(a => a.id === approvalId); },
          'Your computer didn’t receive that answer. Choose again.');
        response = { kind: 'control', requestId: approvalId, accepted: true };
      }
      if (response.kind !== 'control' || !response.accepted) throw new Error(response.kind === 'control' ? response.message ?? 'The computer did not accept this action.' : 'Unexpected control response.');
      // With the relay down, the answered request leaves as the turn's output is read.
      if (this.ready) await this.history(entry);
    } else if (method === 'reorderQueued') {
      await this.reorderQueued(entry, args);
    } else if (method === 'setQueuePaused') {
      if (args.paused === false) this.requireAccount(entry);
      this.requireActing(entry);
      if (!(this.ready || this.actsHere(entry)) || !this.features?.includes('queue-pause'))
        throw new Error('Update Lucidity on your computer to pause queued messages.');
      if (typeof args.paused !== 'boolean') throw new Error('Choose whether to pause or resume the queue.');
      if (this.queueControls.has(entry)) throw new Error('Wait for the queued message action to finish.');
      const target = this.project(entry).queue.find(prompt => !this.receipts.has(prompt.id));
      if (!target) throw new Error('No received messages are waiting in the queue.');
      this.queueControls.add(entry);
      try {
        const response = await this.queueControl(entry, { id: uuidv7(), kind: 'queue-control', targetId: target.id, action: args.paused ? 'pause' : 'resume' });
        if (response.kind !== 'control' || !response.accepted) throw new Error(response.kind === 'control' ? response.message ?? 'The computer did not accept this action.' : 'Unexpected control response.');
        if (this.ready) await this.refreshHistory(entry);
      } finally { this.queueControls.delete(entry); }
    } else if (method === 'setBatchMode') {
      this.requireActing(entry);
      if (!(this.ready || this.actsHere(entry)) || !this.features?.includes('queue-batch'))
        throw new Error('Update Lucidity on your computer to change batch mode.');
      const mode = args.mode;
      if (mode !== 'auto' && mode !== 'on' && mode !== 'off') throw new Error('Choose a batch mode.');
      if (this.queueControls.has(entry)) throw new Error('Wait for the queued message action to finish.');
      const view = this.project(entry);
      const targetId = view.queue.find(prompt => !this.receipts.has(prompt.id) && !this.deliveries.has(prompt.id))?.id ?? view.activeId;
      if (!targetId) throw new Error('Batch mode applies while messages are queued or running.');
      this.queueControls.add(entry);
      try {
        const response = await this.queueControl(entry, { id: uuidv7(), kind: 'queue-control', targetId, action: `batch-${mode}` });
        if (response.kind !== 'control' || !response.accepted) throw new Error(response.kind === 'control' ? response.message ?? 'The computer did not accept this action.' : 'Unexpected control response.');
        if (this.ready) await this.refreshHistory(entry);
      } finally { this.queueControls.delete(entry); }
    } else if (method === 'dropQueued' || method === 'steerQueued' || method === 'editQueued') {
      if (method === 'editQueued') this.requireControl(entry);
      else this.requireActing(entry);
      if (this.queueControls.has(entry)) throw new Error('Wait for the queued message action to finish.');
      const view = this.project(entry);
      const queued = view.queue.find(row => row.id === args.promptId);
      if (method === 'steerQueued' && (view.queueSteeringBlocked ||
          (typeof args.expectedActiveId === 'string' && (!queued || view.activeId !== args.expectedActiveId)))) return this.snapshot;
      if (!queued) throw new Error('This message is no longer queued.');
      if (queued.separateTurn && method === 'steerQueued') throw new Error(separateTurnMessage(queued.separateTurn));
      if (queued.separateTurn && method === 'editQueued' && separateTurnBlocksDraft(queued.separateTurn))
        throw new Error('You can leave this message queued or remove it.');
      if (method !== 'dropQueued' && (queued.agentHandoff?.continuationOf || queued.agentHandoff?.kind === 'team-request'))
        throw new Error('This linked or approved message must run as a separate turn.');
      if (this.receipts.has(String(args.promptId)) || this.deliveries.has(String(args.promptId))) throw new Error('Waiting for the computer to receive this message.');
      if (method === 'steerQueued') {
        this.requireAccount(entry);
        if (!(this.ready || this.actsHere(entry)) || !this.steeringAvailable) throw new Error('Steering is unavailable on your paired computer.');
        if (view.queueBlocked || view.reviewRequestId) throw new Error('Review the interrupted turn before using this follow-up.');
        if (!view.activeId) throw new Error('This conversation has no running turn. The message is still queued.');
      }
      this.queueControls.add(entry);
      try {
        let draft: { text: string; images?: import('@lucidity/shared').HarnessImage[]; files?: import('@lucidity/shared').HarnessFile[]; uploadedFiles?: UploadedDocument[] } | undefined;
        if (method === 'editQueued') {
          if (!this.ready || !this.connection.view.presence?.runtime?.features.includes('queue-draft'))
            throw new Error('Update Lucidity on your paired computer to edit queued messages.');
          const local = entry.runs.get(String(args.promptId));
          if (local?.localDraft && !local.replyTo && !local.agentHandoff) {
            draft = { text: local.imageOnly ? '' : local.prompt, images: local.images, files: local.files, uploadedFiles: local.uploadedDocuments };
          } else {
            const identity = this.identity!;
            const prepared = await this.request({ id: uuidv7(), kind: 'queue-control', targetId: String(args.promptId), action: 'draft', includeFiles: true, includeUploadedFiles: true });
            if (prepared.kind !== 'control' || !prepared.accepted || !prepared.queuedDraft)
              throw new Error(prepared.kind === 'control' ? prepared.message ?? 'The queued draft could not be restored.' : 'Unexpected draft response.');
            if (identity !== this.identity || this.entries.get(entry.workspace.id) !== entry) throw new Error('The connection changed. Reopen the conversation.');
            draft = { ...prepared.queuedDraft, uploadedFiles: prepared.queuedDraft.uploadedFiles?.map(file => ({ ...file, identity })) };
          }
          if (draft.uploadedFiles?.length) await this.documentUploads.verify(draft.uploadedFiles);
          this.requireControl(entry);
        }
        const response = await this.queueControl(entry, { id: uuidv7(), kind: 'queue-control', targetId: String(args.promptId),
          action: method === 'steerQueued' ? 'steer' : 'cancel', ...(method === 'steerQueued' ? { activeId: view.activeId } : {}) });
        const steerUnavailable = method === 'steerQueued' && response.kind === 'control' && !response.accepted && !!response.queueSteerUnavailable;
        if (!steerUnavailable && (response.kind !== 'control' || !response.accepted)) throw new Error(response.kind === 'control' ? response.message ?? 'The computer did not accept this action.' : 'Unexpected control response.');
        if (!steerUnavailable && method === 'steerQueued' && view.activeId) {
          const run = entry.runs.get(view.activeId);
          const prompt = entry.runs.get(String(args.promptId));
          if (run && prompt) entry.runs.set(view.activeId, mergeRun(run, { ...run, steering: [{ id: prompt.requestId, prompt: prompt.prompt,
            agentHandoff: prompt.agentHandoff, images: prompt.images, imageCount: prompt.imageCount, imageOnly: prompt.imageOnly, fromQueue: true }] }));
        }
        if (draft) {
          // An accepted withdrawal must return its draft even if history is unavailable.
          this.scheduleHistory(entry);
          return { snapshot: this.snapshot, ...draft };
        }
        // A stale steering attempt was refused before mutation. Refresh without replaying it.
        try { if (this.ready) await this.refreshHistory(entry); } catch (error) { if (!steerUnavailable) throw error; }
      } finally { this.queueControls.delete(entry); }
    } else {
      if (method === 'createFolder' && !this.connection.view.presence?.runtime?.features.includes('workspace-folders'))
        throw new Error('Update or restart the Lucidity service on your computer to create folders.');
      if (method === 'imagePreview' && !this.connection.view.presence?.runtime?.features.includes('image-preview'))
        throw new Error('Image previews need an update on your paired computer.');
      const action = method === 'imagePreview' ? 'read'
        : method === 'terminalOpen' && this.connection.view.presence?.readOnly !== false ? 'terminalRead' : method;
      const command = WorkspaceIOCommandSchema.parse({ ...this.scope(entry), operation: { ...args, action, ...(method === 'imagePreview' ? { format: 'image' } : {}) } });
      if (!WORKSPACE_IO_READ_ACTIONS.has(action)) this.requireControl(entry);
      const result = await this.io(entry, command.operation);
      if (method === 'changes' && result && typeof result === 'object' && 'branch' in result && typeof result.branch === 'string' &&
          entry.workspace.branch !== result.branch && this.entries.get(entry.workspace.id) === entry) {
        entry.workspace.branch = result.branch;
        if (!entry.workspace.isolated) {
          const repo = this.repos.find(repo => repo.id === entry.workspace.repoId);
          if (repo) repo.branch = result.branch;
        }
        this.publish();
      }
      return result;
    }
    this.publish(); return this.snapshot;
  }
}
