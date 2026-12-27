/** An inline image input. Adapters send it without writing a temporary file. */
export interface ExecutorImage {
  /** IANA media type Anthropic vision accepts: `image/jpeg | image/png | image/gif | image/webp`. */
  mediaType: string;
  /** Raw base64 payload, with no `data:` URI prefix. */
  dataBase64: string;
}

export type AgentProvider = 'claude' | 'codex';
export interface ExecutorApproval {
  id: string;
  toolName: string;
  toolInput: Record<string, unknown>;
  cwd?: string;
}
export type ExecutorModel = import('@lucidity/shared').AgentModelOption;

export interface ProviderRunRef {
  accountId?: string;
  sessionId?: string;
  turnId?: string;
  pid?: number;
  /** Commands do not necessarily have a native inference turn. */
  inspectionDisabled?: boolean;
}
export type ProviderInspection =
  | { status: 'completed'; result: ExecutorResult }
  | { status: 'unknown' | 'unsupported'; reason: string };

export interface ExecutionSettingsReport {
  stage: 'resolved' | 'runtime-confirmed';
  settings: import('@lucidity/shared').AgentExecutionSettings;
  sessionId?: string;
  evidence?: string;
}

export interface ExecutionGuards {
  /** Re-evaluate host policy after waiting for ownership or provider setup. */
  assertRoute?: () => void;
  /** Check the workspace reported by the Codex connection about to receive work. */
  assertCodexIdentity?: (workspaceId: string | undefined) => void;
  /** Whether a signed-out profile must stop without provider fallback. */
  codexWorkspaceRequired?: () => boolean;
}

/** Ends a turn that only waits on jobs. See `onBackgroundWait`. */
export type BackgroundRelease = () => false | (() => void);

export interface ExecutorRunInput extends ExecutionGuards {
  /** Internal host profile identity; never an OAuth token. */
  accountId?: string;
  /** Durable execution receipt. Report only observed provider fields as runtime-confirmed. */
  onExecutionSettings?: (report: ExecutionSettingsReport) => void;
  /** Local adapter boundaries for opt-in turn timing. Dispatch is the provider handoff. */
  /** Claude has answered and only background jobs keep the turn open. `release` ends the
   * turn now and leaves the jobs running for this conversation's next turn, which reports
   * them. It returns false once Claude is working again, otherwise a function that stops the
   * jobs if no turn has taken them over. Called with nothing once the wait is over. */
  onBackgroundWait?: (release: BackgroundRelease | undefined) => void;
  onProviderTiming?: (stage: 'provider_setup_start' | 'provider_ready' | 'inference_dispatch') => void;
  /** A caller coordinating its own fallback disables the router's additional attempt. */
  automaticFallback?: boolean;
  /** Lucidity request identity, used for live controls; unrelated to provider session IDs. */
  requestId?: string;
  /** Synchronous durable write. A failure must prevent further provider work. */
  onRecovery?: (ref: ProviderRunRef) => void;
  /** Interactive callers can provide a permission surface. Absent means deny. */
  onApproval?: (approval: ExecutorApproval) => Promise<boolean>;

  /** The main user prompt. */
  userPrompt: string;
  /** Instructions appended to the engine's defaults. */
  systemPrompt?: string;
  /** Inline vision inputs, sent with the text as one user message. */
  images?: ExecutorImage[];
  /** Structured interpretation: disable native tools as well as MCP. */
  noTools?: boolean;
  /** Fresh shared-surface session without inherited instructions, memory or native tools. Explicit MCP is allowed. */
  isolateContext?: boolean;
  /** JSON Schema for a machine-readable final answer. Callers still validate it. */
  outputSchema?: Record<string, unknown>;
  /** Model alias or full id (`--model`). Falls back to the executor default. */
  model?: string;
  /** Explicit consent for this turn only, bound to the resolved provider and model. */
  fastMode?: import('@lucidity/shared').CodeRequest['fastMode'];
  /** Reasoning-effort level (`--effort`): `low | medium | high | xhigh | max`.
   *  Falls back to the executor default; unset leaves the CLI's own default. */
  effort?: string;
  /** Choices explicitly scoped to a conversation and its provider. */
  modelPreferences?: import('@lucidity/shared').WorkspaceModelPreferences;
  /** Hard timeout in ms. Omit for the adapter default; null disables the timer.
   * Cancellation and provider failures still apply to runs without a deadline. */
  timeoutMs?: number | null;
  /**
   * Explicit MCP servers and auto-approved tool patterns. Writable coding runs
   * also inherit the user's provider integrations and their permissions. Other
   * runs expose only these explicit servers; noTools disables them as well.
   */
  mcp?: {
    /** Path to a hermetic MCP config JSON (see the daemon's generator, later). */
    configPath: string;
    /** Tool patterns to auto-approve, e.g. `["mcp__lucidity__*"]`. */
    allowedTools?: string[];
  };
  /** Cooperative cancellation (e.g. daemon shutdown). */
  /** The caller can hold this turn and run it again, so give it back when the
   * provider has been unreachable this long and nothing has run. */
  releaseWhenOffline?: { afterMs: number };
  signal?: AbortSignal;
  /** Assign a specific session id (interactive chat, turn 1). */
  sessionId?: string;
  /** Resume an existing chat session by id (subsequent turns); systemPrompt/model are already bound. */
  resume?: string;
  /** Start a new session on this provider instead of the role default. A `resume` wins. */
  provider?: AgentProvider;
  /** Working directory for the run (the target repo for a coding turn, M7). */
  cwd?: string;
  /** Extra variables for the agent's process, on top of the sanitised daemon environment. */
  env?: Record<string, string>;
  /** Compatibility policy names; each adapter maps them to native permissions. */
  permissionMode?:
    | 'default'
    | 'acceptEdits'
    | 'plan'
    | 'auto'
    | 'bypassPermissions';
  /** Tools to pre-approve (`--allowedTools`), the static first filter before auto mode. */
  allowedTools?: string[];
  /** Native read tools available to a scoped automation. MCP tools are scoped separately. */
  readTools?: Array<'Read' | 'Glob' | 'Grep' | 'WebSearch' | 'WebFetch'>;
}

/** Streaming event from {@link AgentExecutor.runStream}. */
export type ExecutorStreamEvent =
  | { type: 'compaction'; phase: 'start' | 'end' }
  /** The provider is retrying a failed request itself. The turn still ends with `done` or an error. */
  | { type: 'retry'; attempt: number; maxRetries: number; retryInMs: number; kind?: import('@lucidity/shared').ProviderErrorKind; provider?: AgentProvider }
  | { type: 'attachment'; attachment: import('@lucidity/shared').ChatAttachment }
  | { type: 'decisions'; set: import('@lucidity/shared').DecisionSet }
  | { type: 'session'; sessionId: string }
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; name: string; phase: 'start' | 'end'; itemId?: string; outcome?: string }
  | { type: 'done'; text: string; sessionId?: string; costUsd?: number };

export interface ExecutorResult {
  /** The model's text response. */
  text: string;
  /** Engine session id, when reported (e.g. Claude Code json output). */
  sessionId?: string;
  /** Run cost in USD, when reported. */
  costUsd?: number;
}

export interface SteeringOptions {
  /** Wait for provider acknowledgement when delivery changes turn permissions. */
  requireProviderAck?: boolean;
}

export type SteeringState = 'starting' | 'active' | 'stopped' | 'not_running' | 'unknown';

/** Shared model-engine boundary for local subscription adapters and other hosts. */
export interface AgentExecutor {
  bindInput?(input: ExecutorRunInput): ExecutorRunInput;
  allowsAutomaticFallback?(input: ExecutorRunInput): boolean;
  health?(): import('@lucidity/shared').ProviderHealth;
  /** Stable id for logs, e.g. `"claude-code"`. */
  readonly name: string;
  /** Strict providers report resume failures instead of silently starting memoryless. */
  readonly strictResume?: boolean;
  readonly recoveryCapability?: 'native-turn' | 'completion-receipt';
  inspect?(ref: ProviderRunRef, options?: ExecutionGuards & { cwd?: string; timeoutMs?: number }): Promise<ProviderInspection>;
  /** Resolves once input is accepted by the provider transport. */
  steer?(requestId: string, text: string, images?: ExecutorImage[], options?: SteeringOptions): Promise<void>;
  /** Local lifecycle snapshot for diagnostics; never probes the provider. */
  steeringState?(requestId: string): SteeringState;
  /** Interrupt a turn owned by this adapter, including conductor workers. */
  interrupt?(requestId: string): Promise<boolean>;
  models?(input?: ExecutorRunInput): Promise<ExecutorModel[]>;
  mcpStatus?(input?: ExecutionGuards & Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>): Promise<import('@lucidity/shared').AgentMcpServer[]>;
  usage?(options?: import('./usage.js').UsageOptions): Promise<import('@lucidity/shared').AiUsage>;
  /** Commands implemented by this adapter and available in the provider runtime. */
  commands?(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>): Promise<import('@lucidity/shared').AgentCommandOption[]>;
  dispose?(): Promise<void>;

  /** Hold the same session and workspace through preparation and result collection. */
  withOwnership?<T>(input: ExecutorRunInput, action: () => Promise<T>): Promise<T>;
  run(input: ExecutorRunInput): Promise<ExecutorResult>;
  /** Optional token-streaming variant for interactive chat. */
  runStream?(input: ExecutorRunInput): AsyncIterable<ExecutorStreamEvent>;
}
