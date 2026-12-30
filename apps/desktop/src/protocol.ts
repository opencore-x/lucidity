/** The renderer never receives filesystem or process handles. */
import type { DesktopCommand } from './commands.js';
import type { ConversationOverviewState, ConversationSource, ConversationSourceResult } from '@lucidity/shared';
import type { AgentModelOption, ComputerPresence, TerminalOutput, ImagePreview, HarnessImage, HarnessFile, WorktreeOperation, ShellCommand, ProviderRetry, SeparateTurnReason } from '@lucidity/shared';
import type { ToolMark } from '@lucidity/shared/chat-activity';
import type { TaskRequests } from './taskService.js';
import type { NotesRequests } from './notesService.js';
import type { ComputerSettingsRequests } from './computerSettings.js';
import type { ChatRequests, ChatEvent } from './chatService.js';
import type { PeopleRequests } from './peopleService.js';
import type { RepositoryRequestMethods } from './repositoryRequestService.js';
import type { GitHubContributionsService } from './githubContributions.js';
export interface ConnectionView {
  auth: 'signed-out' | 'waiting' | 'signed-in';
  account?: { id: string; name: string; email: string; avatarUrl?: string | null };
  newDevices?: import('@lucidity/shared').AccountDevice[];
  approvalCode?: string;
  connected: boolean;
  workReady?: boolean;
  compatibility?: 'checking' | 'updating' | 'blocked';
  signInRequired?: boolean;
  presence: ComputerPresence | null;
  localComputerId?: string;
  directReadEvidence?: import('@lucidity/shared').DirectReadEvidence[];
  message?: string;
  device?: import('@lucidity/shared').ControlDeviceProfile & { id: string };
}
export interface ComputerSetupInfo {
  localName: string;
  platform: string;
  sharedCredential?: boolean;
  activeWork?: boolean;
  status: 'idle' | 'preparing' | 'checking' | 'failed' | 'connected' | 'disconnected' | 'changed';
  message?: string;
  computerId?: string;
  verifiedLocal?: boolean;
}
export type Provider = 'claude' | 'codex';
export interface SubscriptionUsage {
  accountScope?: string;
  scope: number;
  sections: (import('@lucidity/shared').UsageSection & { provider: Provider; canRead: boolean; checked: boolean })[];
  notice?: string;
}
export type ApprovalMode = 'auto' | 'default';
export type TurnStatus =
  | 'idle'
  | 'running'
  | 'needs-approval'
  | 'interrupted'
  | 'failed';
export interface MessageImage { requestId: string; steeringId?: string; index: number; name?: string; dataUrl?: string }
export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'notice';
  text: string;
  canReply?: boolean;
  replyTo?: ConversationSource;
  provider?: Provider;
  at?: number;
  live?: boolean;
  compacting?: boolean;
  /** The provider is retrying a failed request; shown under the orb until the turn moves on. */
  retrying?: ProviderRetry;
  /** The reply is finished and only a background job holds the turn open. */
  waitingOnJob?: string;
  startedAt?: number;
  finishedAt?: number;
  stopped?: boolean;
  tools?: ToolMark[];
  changes?: { added: number; removed: number };
  images?: MessageImage[];
  attachments?: import('@lucidity/shared').ChatAttachment[];
  attachmentRequestId?: string;
  decisions?: import('@lucidity/shared').DecisionSet[];
  shell?: ShellCommand;
  fileNames?: string[];
  agentReport?: { label: string; body: string };
  agentHandoff?: import('@lucidity/shared').AgentHandoff;
  /** An agent message injected into a running turn rather than run as its own. */
  steered?: boolean;
  /** `transient` marks a plain send in flight, which the app shows only once it has taken a few seconds. */
  delivery?: { id: string; label: string; retryable: boolean; removable?: boolean; transient?: boolean };
  /** A failed provider turn's meaning and original text, for its hint and Details. */
  failure?: { kind?: import('@lucidity/shared').ProviderErrorKind; detail?: string };
}
export interface QueueMove {
  targetId: string;
  expectedOrder: string[];
  beforeId?: string;
}
export interface QueuedPrompt {
  queuePosition?: number;
  separateTurn?: SeparateTurnReason;
  at?: number;
  delivery?: Message['delivery'];
  replyTo?: ConversationSource;
  waitingForInternet?: boolean;
  /** Why this message still waits although the agent only waits on a background job. */
  note?: string;
  agentHandoff?: import('@lucidity/shared').AgentHandoff;
  fileNames?: string[];
  imageCount?: number;
  id: string;
  text: string;
  pending?: boolean;
}
/** The scope binds a composer choice to the current account and workspace. It never leaves desktop. */
export interface FastChoice { provider: Provider; model: string; scope: string }

export interface Workspace {
  modelScope?: string;
  selectedModel?: AgentModelOption;
  fastOption?: FastChoice;
  planRevision?: number;
  id: string;
  orchestrationMode?: 'orchestrator' | 'direct' | 'worker';
  orchestrationPending?: boolean;
  orchestratorWorkspaceId?: string;
  /** Parent for a temporary Worker assignment in an Agent worktree. */
  assignedByWorkspaceId?: string;
  canChangeOrchestration?: boolean;
  /** The computer can create this repository's Orchestrators and Workers with their role. */
  canCreateRoles?: boolean;
  mcpScope?: string;
  mcp?: import('./mcpInventory.js').McpInventoryState;
  conversationRevision?: string;
  name: string;
  shortName?: string;
  path: string;
  repoPath: string;
  branch: string;
  baseBranch: string;
  baseSha: string;
  isolated: boolean;
  provider: Provider;
  permissionMode: ApprovalMode;
  model: string;
  runCommand: string;
  sessions: Partial<Record<Provider, string>>;
  messages: Message[];
  queue: QueuedPrompt[];
  queuePaused: boolean;
  queueManuallyPaused?: boolean;
  queueBlocked?: boolean;
  queueChecking?: boolean;
  /** Why queued messages are held while the computer's account rules are checked. */
  routeWait?: 'connection' | 'repository';
  canReorderQueue?: boolean;
  canPauseQueue?: boolean;
  /** The relay is down and the agent on this Mac can still stop this worktree's turn. */
  canStopHere?: boolean;
  status: TurnStatus;
  completedTurnId?: string;
  providerTurnFailed?: boolean;
  activity?: string;
  error?: string;
  repoId?: string;
  repoHtmlUrl?: string;
  exclusiveAccount?: import('./exclusiveAccount.js').ExclusiveAccount;
  exclusiveAccountDisplay?: import('./exclusiveAccount.js').ExclusiveAccountDisplay;
  workerId?: string;
  mode?: 'in-place' | 'worktree';
  effort?: string;
  writable?: boolean;
  nextBefore?: string;
  olderHistoryStatus?: import('@lucidity/shared').HistoryPageStatus;
  historyGapBefore?: string;
  historyLoading?: boolean;
  canSend?: boolean;
  /** The computer is away, and this saved conversation can hold a message for it. */
  canQueue?: boolean;
  directSend?: 'same-host' | 'lan';
  canArchive?: boolean;
  hasActiveTurn?: boolean;
  activeTurnId?: string;
  stopping?: boolean;
  preparing?: boolean;
  preparationError?: string;
  lifecycle?: WorktreeOperation;
  canSteerQueued?: boolean;
  queueSteeringBlocked?: 'linked-reply';
  canEditQueued?: boolean;
  composerNotice?: string;
  toolsAvailable?: boolean;
  messageReplyAvailability?: import('./messageReplyAvailability.js').MessageReplyAvailability;
  imagePreviewsAvailable?: boolean;
  shellCommandsAvailable?: boolean;
  canStopShell?: boolean;
  queueStatusAvailable?: boolean;
  /** The computer's batch mode for this conversation while messages are queued or running. */
  batch?: { on: boolean; mode: 'auto' | 'on' | 'off' };
  canBatch?: boolean;
  /** Catalog entries stay available to Open, without filling the sidebar. */
  opened?: boolean;
  reviewRequestId?: string;
}
export interface Approval {
  id: string;
  workspaceId: string;
  toolName: string;
  input: string;
}
export interface Snapshot {
  /** Diagnostic correlation, present only in an opted-in send response. */
  tracedRequestId?: string;
  version: 1;
  revision?: number;
  workReady?: boolean;
  attachmentReconnect?: number;
  restoringWorkspaces?: boolean;
  /** Offline, and this Mac refused to list its conversations. */
  localAccessRefused?: boolean;
  desktopNavigation?: { accountId: string; computerId: string; connection: number };
  usage?: SubscriptionUsage;
  workspaces: Workspace[];
  activeId?: string;
  approvals: Approval[];
  /** The computer's batch mode wording, for the composer's batch chip. */
  batchInstructions?: string;
}
export interface FileContent {
  path: string;
  text: string;
  version: string;
}
export interface FileIndex {
  paths: string[];
  directories?: string[];
  truncated: boolean;
}
export interface Change {
  path: string;
  status: string;
  previousPath?: string;
}
export interface Changes {
  branch: string;
  head: string;
  upstream?: string | null;
  ahead?: number;
  behind?: number;
  files: Change[];
  committed?: { base: string; files: Change[] };
  committedError?: string;
}
export interface FileDiff {
  committed?: boolean;
  path: string;
  before: string;
  after: string;
  base: string;
}
export type SaveResult =
  | { ok: true; file: FileContent }
  | { ok: false; disk: FileContent | null };
export type RepositoryFolderScan = {
  accountId: string;
  computerId: string;
  folders: { name: string; path: string }[];
} & ({ status: 'scanning' } | { status: 'complete'; count: number } | { status: 'failed'; message: string });
export interface Requests extends ChatRequests, TaskRequests, NotesRequests, ComputerSettingsRequests, PeopleRequests, RepositoryRequestMethods {
  githubConnection: { input: { accountId: string }; output: Awaited<ReturnType<GitHubContributionsService['connection']>> };
  githubContributions: { input: { accountId: string; refresh?: boolean }; output: Awaited<ReturnType<GitHubContributionsService['contributions']>> };
  githubConnect: { input: { accountId: string }; output: void };
  publishDesktopNavigation: { input: NonNullable<Snapshot['desktopNavigation']> & { openRepos: string[] }; output: void };
  automationJobs: { input: void; output: import('./automations.js').AutomationJobRow[] };
  automationPlan: { input: { jobId: string }; output: import('./automations.js').AutomationPlanView };
  automationChats: { input: void; output: import('./automations.js').AutomationChatOption[] };
  automationSetChat: { input: { jobId: string; chat: { repoId: string; workerId?: string } | null }; output: void };
  automationApprove: { input: import('zod').input<typeof import('./automationApproval.js').ApproveAutomationSchema>; output: void };
  webhookAutomations: { input: void; output: import('./automations.js').WebhookRow[] };
  automationChatSend: { input: { scope: string; id: string; text: string; resume?: string; model?: import('@lucidity/shared').WorkspaceModelPreferences; webhook?: import('./automations.js').WebhookChatContext }; output: void };
  automationChatWatch: { input: { scope: string; id: string; seq: number }; output: void };
  automationChatApprove: { input: { scope: string; id: string; approvalId: string; allow: boolean }; output: void };
  automationChatStop: { input: { scope: string; id: string }; output: void };
  prepareChatAttachment: { input: { workspaceId: string; requestId: string; attachment: import('@lucidity/shared').ChatAttachment }; output: string };
  loadChatImage: { input: Requests['prepareChatAttachment']['input']; output: import('./chatImageDownload.js').ChatImageDownload };
  saveChatAttachment: { input: Requests['prepareChatAttachment']['input']; output: boolean };
  revealChatAttachment: { input: Requests['prepareChatAttachment']['input']; output: boolean };
  quickLookAttachment: { input: Requests['prepareChatAttachment']['input']; output: boolean };
  chatAttachmentFileMenu: { input: Requests['prepareChatAttachment']['input']; output: boolean };
  dragChatAttachment: { input: Requests['prepareChatAttachment']['input']; output: boolean };
  copyChatImage: { input: Requests['prepareChatAttachment']['input']; output: void };
  readChatAttachment: { input: { workspaceId: string; command: import('@lucidity/shared').AttachmentReadCommand }; output: import('@lucidity/shared').AttachmentReadResult };
  addRepositoryFolders: { input: void; output: { id: string; path: string }[] | null };
  repositoryFolderScan: { input: void; output: RepositoryFolderScan | null };
  stageDocument: { input: { workspaceId: string; command: import('./documentTypes.js').DocumentStageCommand }; output: { fileId: string; document?: import('./documentTypes.js').UploadedDocument } };
  prepareImages: { input: { workspaceId: string; images: HarnessImage[] }; output: void };
  providerMcpStatus: { input: { workspaceId: string; refresh?: boolean }; output: import('@lucidity/shared').AgentMcpServer[] };
  readAccountUsage: {
    input: { scope: string; inspect?: import('@lucidity/shared').UsageAccountKey };
    output: import('@lucidity/shared').AccountUsageResult;
  };
  readUsage: { input: { scope: number; refresh?: boolean }; output: void };
  notificationHealth: { input: void; output: { available: boolean; issue?: 'daemon_updating' } };
  updateWorktreePlan: { input: { workspaceId: string; update: import('@lucidity/shared').PlanUpdate }; output: import('@lucidity/shared').WorktreePlan };
  conversationOverview: { input: { workspaceId: string; retry?: boolean }; output: ConversationOverviewState };
  messageSource: { input: { workspaceId: string; messageId?: string; source?: ConversationSource }; output: ConversationSourceResult };
  overviewSource: { input: { workspaceId: string; source: ConversationSource }; output: ConversationSourceResult };
  discardDelivery: { input: { workspaceId: string; id: string }; output: Snapshot };
  retryDelivery: { input: { workspaceId: string; id: string }; output: Snapshot };
  shellStart: { input: { workspaceId: string; command: string }; output: Snapshot };
  shellStop: { input: { workspaceId: string; id: string }; output: Snapshot };
  windowState: { input: void; output: { fullscreen: boolean } };
  appUpdateState: { input: void; output: import('./appUpdates.js').AppUpdateState };
  checkAppUpdate: { input: void; output: void };
  downloadAppUpdate: { input: string; output: void };
  restartForAppUpdate: { input: void; output: void };
  applicationMenu: { input: { id: 'file' | 'edit' | 'view' | 'window'; x: number; y: number }; output: void };
  connection: { input: void; output: ConnectionView };
  connectionHealth: { input: { accountId: string; computerId: string; history: boolean }; output: import('@lucidity/shared').ConnectionHealth | null };
  signIn: { input: void; output: ConnectionView };
  signOut: { input: void; output: ConnectionView };
  takeControl: { input: void; output: ConnectionView };
  daemonSetupState: { input: void; output: import('./daemonSetup.js').DaemonSetupState };
  startDaemonSetup: { input: void; output: import('./daemonSetup.js').DaemonSetupState };
  computerSetupInfo: { input: void; output: ComputerSetupInfo };
  switchComputer: { input: { expectedComputerId: string; expectedPairedAt: string }; output: ComputerSetupInfo };
  disconnectComputer: { input: { expectedComputerId: string; expectedPairedAt: string }; output: ComputerSetupInfo };
  deviceActivity: { input: { state: import('@lucidity/shared').DeviceActivity }; output: void };
  listDevices: { input: void; output: import('@lucidity/shared').DeviceList };
  renameAccountDevice: { input: { id: string; name: string }; output: void };
  removeAccountDevice: { input: { id: string }; output: void };
  reviewDevices: { input: { through: string; accountId?: string }; output: void };
  renameDevice: { input: { name: string }; output: ConnectionView };
  commit: {
    input: { workspaceId: string; message: string; files: string[] };
    output: { message: string; head: string };
  };
  push: { input: { workspaceId: string }; output: { branch: string } };
  pullRequest: {
    input: { workspaceId: string; title: string; body: string; base: string };
    output: { url: string; state: string };
  };
  providerModels: {
    input: { workspaceId: string; provider: Provider; refresh?: boolean };
    output: AgentModelOption[];
  };
  /** Preview where a repository will be cloned, or clone it and return its Main workspace. */
  cloneRepository: {
    input: { source: string; root?: string; plan?: boolean };
    output: { plan: import('@lucidity/shared').ClonePlan; cloned?: boolean; workspaceId?: string };
  };
  confirmClose: { input: { saved: boolean }; output: void };
  createFile: {
    input: { workspaceId: string; path: string };
    output: FileContent;
  };
  createFolder: {
    input: { workspaceId: string; path: string };
    output: { path: string };
  };
  renameFile: {
    input: { workspaceId: string; path: string; next: string };
    output: FileContent;
  };
  deleteFile: {
    input: { workspaceId: string; path: string; version: string };
    output: { recoveryId: string };
  };
  restoreFile: {
    input: { workspaceId: string; recoveryId: string };
    output: FileContent;
  };
  search: {
    input: { workspaceId: string; query: string };
    output: {
      matches: { path: string; line: number; column: number; text: string }[];
      truncated: boolean;
    };
  };
  announcementTargets: { input: { workspaceIds: string[] }; output: { workspaces: Workspace[]; errors: Record<string, string> } };
  sendAnnouncement: { input: { workspaceId: string; text: string }; output: { requestId: string } };
  snapshot: { input: void; output: Snapshot };
  resendSnapshot: { input: void; output: void };
  chooseRepository: { input: void; output: Snapshot | null };
  activate: { input: { workspaceId: string }; output: Snapshot };
  olderHistory: { input: { workspaceId: string }; output: Snapshot };
  conversationSearch: { input: { workspaceId: string; revision: string; token: string; search: import('@lucidity/shared').ConversationSearchRequest };
    output: import('@lucidity/shared').ConversationSearchResult };
  cancelConversationSearch: { input: { token: string }; output: void };
  /** `role` creates from the sidebar: a standalone Orchestrator, or a Worker of the selected Orchestrator. */
  newTask: { input: { workspaceId: string; asOrchestrator?: boolean; role?: 'orchestrator' | 'worker' }; output: Snapshot };
  archiveWorkspace: { input: { workspaceId: string }; output: Snapshot };
  renameWorkspace: { input: { workspaceId: string; title: string }; output: Snapshot };
  setOrchestrationMode: { input: { workspaceId: string; mode: 'direct' | 'orchestrator' }; output: Snapshot };
  refreshWorkspaceName: { input: { workspaceId: string }; output: Snapshot };
  files: { input: { workspaceId: string }; output: FileIndex };
  read: { input: { workspaceId: string; path: string }; output: FileContent };
  imagePreview: { input: { workspaceId: string; path: string }; output: ImagePreview };
  save: {
    input: { workspaceId: string; path: string; text: string; version: string };
    output: SaveResult;
  };
  changes: { input: { workspaceId: string }; output: Changes };
  diff: { input: { workspaceId: string; path: string; committed?: boolean }; output: FileDiff };
  workspaceSettings: { input: { workspaceId: string }; output: Workspace };
  settings: {
    input: {
      workspaceId: string;
      provider: Provider;
      permissionMode: ApprovalMode;
      model: string;
      runCommand: string;
      effort?: string;
    };
    output: Snapshot;
  };
  pastedText: { input: { workspaceId: string; requestId: string; index: number; offset?: number; limit?: number }; output: { text: string; nextOffset?: number } };
  messageImage: { input: { workspaceId: string; requestId: string; steeringId?: string; index: number }; output: string };
  exportMessageImage: { input: Requests['messageImage']['input'] & { action: 'save' | 'copy' }; output: boolean };
  send: { input: { workspaceId: string; text: string; fastMode?: FastChoice; replyTo?: ConversationSource; images?: HarnessImage[]; files?: HarnessFile[]; uploadedFiles?: import('./documentTypes.js').UploadedDocument[] }; output: Snapshot };
  steer: { input: { workspaceId: string; text: string; fastMode?: FastChoice; images?: HarnessImage[]; files?: HarnessFile[]; uploadedFiles?: import('./documentTypes.js').UploadedDocument[]; queueIfUnavailable?: boolean }; output: Snapshot };
  stop: { input: { workspaceId: string }; output: Snapshot };
  approve: {
    input: { workspaceId: string; approvalId: string; allow: boolean };
    output: Snapshot;
  };
  reorderQueued: { input: { workspaceId: string } & QueueMove; output: Snapshot };
  setQueuePaused: { input: { workspaceId: string; paused: boolean }; output: Snapshot };
  setBatchMode: { input: { workspaceId: string; mode: 'auto' | 'on' | 'off' }; output: Snapshot };
  dropQueued: {
    input: { workspaceId: string; promptId: string };
    output: Snapshot;
  };
  editQueued: {
    input: { workspaceId: string; promptId: string };
    output: { snapshot: Snapshot; text: string; images?: HarnessImage[]; files?: HarnessFile[]; uploadedFiles?: import('./documentTypes.js').UploadedDocument[] };
  };
  steerQueued: {
    input: { workspaceId: string; promptId: string; expectedActiveId?: string };
    output: Snapshot;
  };
  terminalOpen: {
    input: {
      workspaceId: string;
      cols: number;
      rows: number;
      kind?: 'shell' | 'run';
    };
    output: TerminalOutput;
  };
  terminalRead: { input: { workspaceId: string; kind: 'shell' | 'run'; generation?: string; cursor?: number }; output: TerminalOutput };
  terminalWrite: {
    input: { workspaceId: string; data: string; kind?: 'shell' | 'run'; generation: string };
    output: void;
  };
  terminalResize: {
    input: {
      workspaceId: string;
      cols: number;
      rows: number;
      kind?: 'shell' | 'run';
      generation: string;
    };
    output: void;
  };
  terminalRestart: {
    input: { workspaceId: string; cols: number; rows: number };
    output: TerminalOutput;
  };
  stopRun: { input: { workspaceId: string }; output: void };
  run: {
    input: { workspaceId: string };
    output: TerminalOutput;
  };
  openExternal: { input: { url: string }; output: void };
}
export type RequestMethod = keyof Requests;
export type HostEvent =
  | { type: 'chat'; accountId: string; event: ChatEvent }
  | { type: 'automationChat'; scope: string; frame: import('./automationChat.js').AutomationFrame }
  | { type: 'memoryActivity'; checking: boolean }
  | { type: 'windowState'; fullscreen: boolean }
  | { type: 'appUpdate'; state: import('./appUpdates.js').AppUpdateState }
  | { type: 'appUpdateCheckRequested'; state: import('./appUpdates.js').AppUpdateState }
  | { type: 'command'; command: DesktopCommand }
  | { type: 'connection'; connection: ConnectionView }
  | { type: 'githubConnectionChanged'; accountId: string; error?: string }
  | { type: 'repositoryFolderScan'; scan: RepositoryFolderScan }
  | { type: 'prepareClose' }
  | { type: 'snapshot'; snapshot: Snapshot; sequence?: number }
  /** `snapshot.workspaces` holds only the changed worktrees; `order` names all of them. */
  | { type: 'snapshotChanges'; snapshot: Snapshot; sequence: number; order: string[] }
  | {
      type: 'terminal';
      workspaceId: string;
      kind: 'shell' | 'run';
      data: string;
    }
  | {
      type: 'terminalExit';
      workspaceId: string;
      kind: 'shell' | 'run';
      exitCode: number;
    }
  | { type: 'hostError'; message: string; workspaceId?: string; code?: string; settled?: boolean };
export interface DesktopBridge {
  platform: string;
  request<K extends RequestMethod>(
    method: K,
    input: Requests[K]['input'],
  ): Promise<Requests[K]['output']>;
  subscribe(listener: (event: HostEvent) => void): () => void;
}
