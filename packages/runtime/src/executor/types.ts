/**
 * A base64 image attached to a run (a vision input). Sent to `claude -p` as a
 * stream-json content block — exactly like a pasted image in interactive Claude
 * Code — and never written to disk, so the conversational deny-list stays intact.
 */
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
export interface ExecutorModel {
  id: string;
  label: string;
  efforts: string[];
}

export interface ExecutorRunInput {
  /** Lucidity request identity, used for live controls; unrelated to provider session IDs. */
  requestId?: string;
  /** Interactive callers can provide a permission surface. Absent means deny. */
  onApproval?: (approval: ExecutorApproval) => Promise<boolean>;

  /** The main prompt (passed to `claude -p "<userPrompt>"`). */
  userPrompt: string;
  /** System prompt appended to the engine's default (`--append-system-prompt`). */
  systemPrompt?: string;
  /**
   * Vision inputs. When present the run switches to `--input-format stream-json`
   * and the prompt + images are sent as one user message with content blocks
   * (image blocks first, then the text), just like a pasted image in interactive
   * Claude Code. Nothing touches the filesystem, so a conversational run keeps its
   * file/shell deny-list. Absent (the common case) → today's plain-text stdin path.
   */
  images?: ExecutorImage[];
  /** Model alias or full id (`--model`). Falls back to the executor default. */
  model?: string;
  /** Reasoning-effort level (`--effort`): `low | medium | high | xhigh | max`.
   *  Falls back to the executor default; unset leaves the CLI's own default. */
  effort?: string;
  /** Hard timeout in ms; the run is aborted/killed if exceeded. */
  timeoutMs?: number;
  /**
   * Optional MCP tool wiring for *agentic* runs (later chunks). When set, the
   * executor passes `--mcp-config` + `--strict-mcp-config` and auto-approves the
   * listed tools. Chunk 0's briefing pre-fetches its data and leaves this unset,
   * so the run makes no tool calls (no permission prompts, frugal, deterministic).
   */
  mcp?: {
    /** Path to a hermetic MCP config JSON (see the daemon's generator, later). */
    configPath: string;
    /** Tool patterns to auto-approve, e.g. `["mcp__lucidity__*"]`. */
    allowedTools?: string[];
  };
  /** Cooperative cancellation (e.g. daemon shutdown). */
  signal?: AbortSignal;
  /** Assign a specific session id (interactive chat, turn 1). */
  sessionId?: string;
  /** Resume an existing chat session by id (subsequent turns); systemPrompt/model are already bound. */
  resume?: string;
  /** Working directory for the run (the target repo for a coding turn, M7). */
  cwd?: string;
  /** Permission mode (`--permission-mode`), e.g. `"auto"` for agentic coding runs (M7). */
  permissionMode?:
    | 'default'
    | 'acceptEdits'
    | 'plan'
    | 'auto'
    | 'bypassPermissions';
  /** Tools to pre-approve (`--allowedTools`), the static first filter before auto mode. */
  allowedTools?: string[];
}

/** Streaming event from {@link AgentExecutor.runStream}. */
export type ExecutorStreamEvent =
  | { type: 'session'; sessionId: string }
  | { type: 'delta'; text: string }
  | { type: 'tool_call'; name: string; phase: 'start' | 'end' }
  | { type: 'done'; text: string; sessionId?: string; costUsd?: number };

export interface ExecutorResult {
  /** The model's text response. */
  text: string;
  /** Engine session id, when reported (e.g. Claude Code json output). */
  sessionId?: string;
  /** Run cost in USD, when reported. */
  costUsd?: number;
}

/**
 * The one seam between Lucid's brain (prompt assembly) and the underlying model
 * engine. Free tier = {@link import('./claudeCode.js').ClaudeCodeExecutor}
 * (`claude --print` on the user's subscription). Later: an Anthropic-SDK executor
 * (Pro) and a Codex executor (platform-risk hedge) — same prompts, different engine.
 */
export interface AgentExecutor {
  /** Stable id for logs, e.g. `"claude-code"`. */
  readonly name: string;
  /** Strict providers report resume failures instead of silently starting memoryless. */
  readonly strictResume?: boolean;
  /** Resolves once input is accepted by the provider transport. */
  steer?(requestId: string, text: string): Promise<void>;
  models?(): Promise<ExecutorModel[]>;
  dispose?(): Promise<void>;

  run(input: ExecutorRunInput): Promise<ExecutorResult>;
  /** Optional token-streaming variant for interactive chat. */
  runStream?(input: ExecutorRunInput): AsyncIterable<ExecutorStreamEvent>;
}
