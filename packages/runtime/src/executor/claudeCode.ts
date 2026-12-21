import { attachmentFromToolResult, decisionSetFromToolResult } from '@lucidity/shared';
import { spawn } from 'node:child_process';
import { createInterface } from 'node:readline';
import type {
  AgentExecutor,
  ExecutorRunInput,
  ExecutorResult,
  ExecutorStreamEvent,
} from './types.js';

/**
 * Env vars that, if present, make `claude -p` bill that path instead of the
 * user's subscription. In non-interactive (`-p`) mode the key is *always* used
 * when present, so the daemon must run `claude` with these unset to keep free
 * BYOAI actually free. (See claude-code-headless.md, authentication precedence.)
 */
const SANITIZED_ENV_KEYS = [
  'ANTHROPIC_API_KEY',
  'ANTHROPIC_AUTH_TOKEN',
  'CLAUDE_CODE_USE_BEDROCK',
  'CLAUDE_CODE_USE_VERTEX',
  'CLAUDE_CODE_USE_FOUNDRY',
] as const;

/**
 * Exec-environment hijack vectors. A remote-triggered coding run (M7) must not
 * inherit these — they can silently rewrite what a shell / build / git actually
 * executes (an agent that can set `GIT_SSH_COMMAND` or `NODE_OPTIONS` is a
 * machine-takeover primitive). Ported from OpenClaw's host-env-security policy
 * (MIT). Applied to every run — hardening the shared executor, not just coding.
 */
const UNSAFE_ENV_KEYS = [
  'NODE_OPTIONS',
  'BASH_ENV',
  'ENV',
  'PROMPT_COMMAND',
  'PS4',
  'GIT_SSH',
  'GIT_SSH_COMMAND',
  'GIT_EXTERNAL_DIFF',
  'GIT_PAGER',
  'PYTHONSTARTUP',
  'PYTHONPATH',
  'PERL5LIB',
  'RUBYOPT',
  'RUBYLIB',
] as const;
const UNSAFE_ENV_PREFIXES = [
  'LD_',
  'DYLD_',
  'BASH_FUNC_',
  'GIT_CONFIG',
  'NPM_CONFIG_',
  'YARN_',
  'TF_VAR_',
];

/**
 * Conversational + MCP-agentic runs (ask / briefing / chat, with or without the
 * scoped Lucidity MCP tools) must NOT touch the filesystem or shell — otherwise
 * "create a file X" would have `claude -p` write into the daemon's cwd. Only coding
 * runs (which set `permissionMode`) get raw file/exec tools; scoped MCP tools are
 * layered ON TOP of this deny-list, never in place of it. Applied whenever
 * `permissionMode` is unset — including tool-enabled chat.
 */
// Passed as separate args (--disallowedTools is variadic in Claude Code 2.x).
// MultiEdit is gone in 2.x (folded into Edit) — including it just logs a warning.
const CONVERSATIONAL_DISALLOWED_TOOLS = [
  'Bash',
  'Write',
  'Edit',
  'NotebookEdit',
];

/**
 * Tools that require an interactive user and so can NEVER work in a one-shot headless `claude -p`:
 * `AskUserQuestion` (no user to answer) and plan-mode's enter/exit. A model that reaches for one —
 * e.g. it gets confused by a stray attachment placeholder and tries to ask a clarifying question —
 * aborts the whole turn with `error_during_execution`. Denied on EVERY run, whatever the permission
 * mode, so the model answers as best it can instead of dead-ending.
 */
const INTERACTIVE_DISALLOWED_TOOLS = [
  'AskUserQuestion',
  'EnterPlanMode',
  'ExitPlanMode',
];

/**
 * Build the stdin payload for a run. Text-only runs send the raw prompt (the
 * cheap default, on `--input-format text`). Image runs send one `--input-format
 * stream-json` user message whose content is each image as a base64 block
 * (images first — Anthropic's recommended ordering) followed by the text prompt.
 */
export function buildStdinPayload(input: ExecutorRunInput): string {
  if (!input.images?.length) return input.userPrompt;
  const content: Array<Record<string, unknown>> = input.images.map((img) => ({
    type: 'image',
    source: { type: 'base64', media_type: img.mediaType, data: img.dataBase64 },
  }));
  if (input.userPrompt) content.push({ type: 'text', text: input.userPrompt });
  return `${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`;
}

/** Feed the payload to `claude --print` over stdin, not as a positional arg — the
 *  variadic `--disallowedTools` would otherwise swallow a trailing prompt. */
function writeStdin(child: ReturnType<typeof spawn>, payload: string): void {
  const stdin = child.stdin;
  if (!stdin) return;
  stdin.on('error', () => {}); // ignore EPIPE if the CLI exits before we finish writing
  stdin.write(payload);
  stdin.end();
}

/**
 * Extract the terminal result object from either `--output-format json` (a single
 * object) or `--output-format stream-json` (NDJSON — the last `type:"result"` line,
 * which image runs produce). Returns undefined when neither shape is present.
 */
export function parseResultObject(
  stdout: string,
): ClaudeJsonResult | undefined {
  try {
    const single = JSON.parse(stdout) as ClaudeJsonResult;
    if (single && typeof single === 'object') return single;
  } catch {
    // Not a single object — fall through to NDJSON scan.
  }
  let result: ClaudeJsonResult | undefined;
  for (const line of stdout.split('\n')) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    try {
      const evt = JSON.parse(trimmed) as ClaudeJsonResult & { type?: string };
      if (evt.type === 'result') result = evt;
    } catch {
      // Skip partial/non-JSON lines.
    }
  }
  return result;
}

/** Remove exec-hijack env vars (exact keys + prefixes). Returns a fresh object. */
export function stripUnsafeEnv(env: NodeJS.ProcessEnv): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = { ...env };
  for (const key of UNSAFE_ENV_KEYS) delete out[key];
  for (const key of Object.keys(out)) {
    if (UNSAFE_ENV_PREFIXES.some((p) => key.startsWith(p))) delete out[key];
  }
  return out;
}

export interface ClaudeCodeExecutorOptions {
  /** CLI binary to invoke. Default: `"claude"` (must be on PATH). */
  command?: string;
  /** Default model alias/id when a run doesn't specify one (e.g. `"opus"`). */
  defaultModel?: string;
  /** Default reasoning-effort level (`--effort`) when a run doesn't specify one
   *  (`low | medium | high | xhigh | max`). Unset leaves the CLI's own default. */
  defaultEffort?: string;
  /** Default hard timeout in ms. Default: 120_000. */
  defaultTimeoutMs?: number;
  /**
   * Long-lived token from `claude setup-token`, set as `CLAUDE_CODE_OAUTH_TOKEN`
   * so fully headless hosts (no prior `/login`) ride the subscription. Optional
   * when the machine already has interactive login credentials in the keychain.
   */
  oauthToken?: string;
}

/** Shape of `claude --print --output-format json` stdout. */
export interface ClaudeJsonResult {
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  is_error?: boolean;
  subtype?: string;
}

/** One line of `--output-format stream-json` output. */
interface StreamLine {
  type?: string;
  event?: {
    type?: string;
    delta?: { text?: string };
    content_block?: { type?: string; name?: string; id?: string };
  };
  message?: { content?: Array<{ type?: string; tool_use_id?: string; is_error?: boolean; content?: unknown }> };
  result?: string;
  session_id?: string;
  total_cost_usd?: number;
  is_error?: boolean;
  subtype?: string;
}

/**
 * Free-tier executor: spawns the official `claude --print` CLI, riding the
 * user's Pro/Max subscription. Never uses `--bare` (incompatible with OAuth/
 * subscription auth).
 *
 * MCP note: the briefing pre-fetches its data and passes no `mcp` wiring, so the
 * run does no tool calls. For agentic runs later, pass `input.mcp` and this
 * executor adds `--mcp-config --strict-mcp-config --allowedTools`.
 */
export class ClaudeCodeExecutor implements AgentExecutor {
  readonly name = 'claude-code';
  private readonly command: string;
  // Mutable so the daemon can swap the default model/effort live from a `setConfig`
  // (Daemon Settings) without restarting — a per-run `input.model`/`input.effort` still
  // overrides these. See {@link setDefaults}.
  private defaultModel?: string;
  private defaultEffort?: string;
  private readonly defaultTimeoutMs: number;
  private readonly oauthToken?: string;

  constructor(opts: ClaudeCodeExecutorOptions = {}) {
    this.command = opts.command ?? 'claude';
    this.defaultModel = opts.defaultModel;
    this.defaultEffort = opts.defaultEffort;
    this.defaultTimeoutMs = opts.defaultTimeoutMs ?? 120_000;
    this.oauthToken = opts.oauthToken;
  }

  /** Swap the default model/effort applied to future runs (the live half of Daemon
   *  Settings). A key present with `undefined` clears that default; an absent key is
   *  left unchanged, so `setDefaults({ effort: 'max' })` won't disturb the model. */
  setDefaults(defaults: { model?: string; effort?: string }): void {
    if ('model' in defaults) this.defaultModel = defaults.model;
    if ('effort' in defaults) this.defaultEffort = defaults.effort;
  }

  run(input: ExecutorRunInput): Promise<ExecutorResult> {
    return new Promise<ExecutorResult>((resolve, reject) => {
      const args = this.buildArgs(input);
      const env = this.buildEnv();
      const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
      const controller = new AbortController();

      let settled = false;
      let timedOut = false;
      const finish = (fn: () => void) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (input.signal)
          input.signal.removeEventListener('abort', onExternalAbort);
        fn();
      };

      const timer = input.timeoutMs === null ? undefined : setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      const onExternalAbort = () => controller.abort();
      if (input.signal) {
        if (input.signal.aborted) controller.abort();
        else
          input.signal.addEventListener('abort', onExternalAbort, {
            once: true,
          });
      }

      const child = spawn(this.command, args, {
        env,
        cwd: input.cwd,
        stdio: ['pipe', 'pipe', 'pipe'],
        signal: controller.signal,
      });
      writeStdin(child, buildStdinPayload(input));

      let stdout = '';
      let stderr = '';
      child.stdout?.on('data', (chunk: Buffer) => {
        stdout += chunk.toString();
      });
      child.stderr?.on('data', (chunk: Buffer) => {
        stderr += chunk.toString();
      });

      child.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code === 'ENOENT') {
          finish(() =>
            reject(
              new Error(
                `Claude Code CLI not found (tried "${this.command}"). Install it and ensure ` +
                  `it is on PATH, or set the executor "command" option. See https://code.claude.com/docs.`,
              ),
            ),
          );
          return;
        }
        if (err.name === 'AbortError') {
          finish(() => reject(this.abortError(timedOut, timeoutMs)));
          return;
        }
        finish(() => reject(err));
      });

      child.on('close', (code) => {
        if (controller.signal.aborted) {
          finish(() => reject(this.abortError(timedOut, timeoutMs)));
          return;
        }
        if (code !== 0) {
          const detail = stderr.trim() || stdout.trim() || `exit code ${code}`;
          finish(() =>
            reject(
              new Error(`Claude Code exited with code ${code}: ${detail}`),
            ),
          );
          return;
        }
        finish(() => {
          try {
            resolve(this.parse(stdout));
          } catch (err) {
            reject(err as Error);
          }
        });
      });
    });
  }

  async *runStream(
    input: ExecutorRunInput,
  ): AsyncIterable<ExecutorStreamEvent> {
    input.onProviderTiming?.('provider_setup_start');
    const args = this.buildStreamArgs(input);
    const env = this.buildEnv();
    const timeoutMs = input.timeoutMs ?? this.defaultTimeoutMs;
    const controller = new AbortController();
    let timedOut = false;
    const timer = input.timeoutMs === null ? undefined : setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
    const onAbort = () => controller.abort();
    if (input.signal) {
      if (input.signal.aborted) controller.abort();
      else input.signal.addEventListener('abort', onAbort, { once: true });
    }

    const child = spawn(this.command, args, {
      env,
      cwd: input.cwd,
      stdio: ['pipe', 'pipe', 'pipe'],
      signal: controller.signal,
    });
    const payload = buildStdinPayload(input);
    if (child.stdin) input.onProviderTiming?.('inference_dispatch');
    writeStdin(child, payload);
    let stderr = '';
    child.stderr?.on('data', (chunk: Buffer) => {
      stderr += chunk.toString();
    });
    let spawnError: NodeJS.ErrnoException | null = null;
    child.on('error', (err: NodeJS.ErrnoException) => {
      spawnError = err;
    });

    try {
      if (!child.stdout)
        throw new Error('Claude Code produced no stdout stream.');
      const rl = createInterface({ input: child.stdout, crlfDelay: Infinity });
      const toolNames = new Map<string, string>();
      for await (const line of rl) {
        const trimmed = line.trim();
        if (!trimmed) continue;
        let evt: StreamLine;
        try {
          evt = JSON.parse(trimmed) as StreamLine;
        } catch {
          continue;
        }
        if (
          evt.type === 'stream_event' &&
          evt.event?.type === 'content_block_delta'
        ) {
          const text = evt.event.delta?.text;
          if (typeof text === 'string' && text.length > 0)
            yield { type: 'delta', text };
        } else if (
          evt.type === 'stream_event' &&
          evt.event?.type === 'content_block_start' &&
          evt.event.content_block?.type === 'tool_use'
        ) {
          // Agentic (coding) runs: surface each tool call so the phone can show a
          // tool-use timeline. `phase:'end'` (via tool_result correlation) is a follow-up.
          const name = evt.event.content_block.name;
          if (name && evt.event.content_block.id) toolNames.set(evt.event.content_block.id, name);
          if (typeof name === 'string' && name.length > 0)
            yield { type: 'tool_call', name, phase: 'start' };
        } else if (evt.type === 'user' && Array.isArray(evt.message?.content)) {
          for (const block of evt.message.content) {
            if (block.type !== 'tool_result' || !block.tool_use_id) continue;
            const name = toolNames.get(block.tool_use_id);
            if (name === 'mcp__lucidity__attach_file' && !block.is_error) {
              const attachment = attachmentFromToolResult(block.content);
              if (attachment) yield { type: 'attachment', attachment };
            }
            if (name === 'mcp__lucidity__present_decisions' && !block.is_error) {
              const set = decisionSetFromToolResult(block.content);
              if (set) yield { type: 'decisions', set };
            }
            toolNames.delete(block.tool_use_id);
          }
        } else if (evt.type === 'result') {
          if (evt.is_error) {
            throw new Error(
              `Claude Code reported an error: ${evt.result ?? evt.subtype ?? 'unknown'}`,
            );
          }
          yield {
            type: 'done',
            text: (evt.result ?? '').trim(),
            sessionId: evt.session_id,
            costUsd: evt.total_cost_usd,
          };
        }
      }
    } finally {
      clearTimeout(timer);
      if (input.signal) input.signal.removeEventListener('abort', onAbort);
      if (child.exitCode === null && !child.killed) child.kill('SIGTERM');
    }

    if (spawnError) {
      const err: NodeJS.ErrnoException = spawnError;
      throw err.code === 'ENOENT'
        ? new Error(
            `Claude Code CLI not found (tried "${this.command}"). Install it and ensure it is on PATH.`,
          )
        : err;
    }
    if (controller.signal.aborted) {
      throw new Error(
        timedOut
          ? `Claude Code stream timed out after ${timeoutMs}ms.`
          : 'Claude Code stream was aborted.',
      );
    }
    if (stderr.trim()) {
      // Non-fatal: surface engine warnings for debugging without failing the stream.
    }
  }

  private buildStreamArgs(input: ExecutorRunInput): string[] {
    const args = [
      '--print',
      '--output-format',
      'stream-json',
      '--include-partial-messages',
      '--verbose',
    ];
    // Image runs send a stream-json user message (text + image blocks) on stdin;
    // text-only runs keep the default `text` input format (a raw prompt string).
    if (input.images?.length) args.push('--input-format', 'stream-json');
    if (input.resume) {
      // Resuming a session keeps its system prompt + model; just send the new message.
      args.push('--resume', input.resume);
    } else {
      if (input.sessionId) args.push('--session-id', input.sessionId);
      if (input.systemPrompt)
        args.push('--append-system-prompt', input.systemPrompt);
      const model = input.model ?? this.defaultModel;
      if (model) args.push('--model', model);
    }
    // Effort is a per-invocation session flag (each `claude -p` is a fresh process),
    // so it sits OUTSIDE the resume branch to reach resumed turns too.
    if (input.noTools) args.push('--tools', '', '--strict-mcp-config', '--setting-sources', '');
    const effort = input.effort ?? this.defaultEffort;
    if (effort) args.push('--effort', effort);
    if (input.permissionMode)
      args.push('--permission-mode', input.permissionMode);
    if (input.allowedTools?.length && !input.noTools)
      args.push('--allowedTools', input.allowedTools.join(','));
    // MCP tools are re-supplied on every invocation (each `claude -p` is a fresh
    // process), so this sits OUTSIDE the resume branch to reach resumed turns too.
    if (input.mcp && !input.noTools) {
      args.push('--mcp-config', input.mcp.configPath, '--strict-mcp-config');
      if (input.mcp.allowedTools?.length)
        args.push('--allowedTools', input.mcp.allowedTools.join(','));
    }
    // Deny raw file/shell on every non-coding run — even MCP-agentic chat: the scoped
    // MCP tools are the only new surface, machine access stays off. Kept last (variadic).
    args.push(
      '--disallowedTools',
      ...INTERACTIVE_DISALLOWED_TOOLS,
      ...(input.permissionMode ? [] : CONVERSATIONAL_DISALLOWED_TOOLS),
    );
    // Prompt goes on stdin, never as a positional arg: --disallowedTools is variadic
    // in Claude Code 2.x and would otherwise swallow the trailing prompt as deny rules.
    return args;
  }

  private buildArgs(input: ExecutorRunInput): string[] {
    // stream-json input requires stream-json output; buffered image runs parse the
    // terminal `result` line out of the NDJSON. Text-only runs keep single-object json.
    const args = input.images?.length
      ? [
          '--print',
          '--input-format',
          'stream-json',
          '--output-format',
          'stream-json',
          '--verbose',
        ]
      : ['--print', '--output-format', 'json'];
    if (input.systemPrompt)
      args.push('--append-system-prompt', input.systemPrompt);
    const model = input.model ?? this.defaultModel;
    if (model) args.push('--model', model);
    if (input.noTools) args.push('--tools', '', '--strict-mcp-config', '--setting-sources', '');
    const effort = input.effort ?? this.defaultEffort;
    if (effort) args.push('--effort', effort);
    if (input.permissionMode)
      args.push('--permission-mode', input.permissionMode);
    if (input.allowedTools?.length && !input.noTools)
      args.push('--allowedTools', input.allowedTools.join(','));
    if (input.mcp && !input.noTools) {
      args.push('--mcp-config', input.mcp.configPath, '--strict-mcp-config');
      if (input.mcp.allowedTools?.length) {
        args.push('--allowedTools', input.mcp.allowedTools.join(','));
      }
    }
    // --disallowedTools is variadic — keep it last so it can't swallow a later flag,
    // and pass the prompt on stdin (below) rather than as a trailing positional.
    // Applied whenever there's no permission mode, so scoped-MCP runs keep file/shell off.
    args.push(
      '--disallowedTools',
      ...INTERACTIVE_DISALLOWED_TOOLS,
      ...(input.permissionMode ? [] : CONVERSATIONAL_DISALLOWED_TOOLS),
    );
    return args;
  }

  private buildEnv(): NodeJS.ProcessEnv {
    const env: NodeJS.ProcessEnv = { ...process.env };
    for (const key of SANITIZED_ENV_KEYS) delete env[key];
    const safe = stripUnsafeEnv(env);
    if (this.oauthToken) safe['CLAUDE_CODE_OAUTH_TOKEN'] = this.oauthToken;
    return safe;
  }

  private parse(stdout: string): ExecutorResult {
    const trimmed = stdout.trim();
    const json = parseResultObject(trimmed);
    if (json) {
      if (json.is_error) {
        throw new Error(
          `Claude Code reported an error: ${json.result ?? json.subtype ?? 'unknown'}`,
        );
      }
      return {
        text: (json.result ?? '').trim(),
        sessionId: json.session_id,
        costUsd: json.total_cost_usd,
      };
    }
    return { text: trimmed };
  }

  private abortError(timedOut: boolean, timeoutMs: number): Error {
    return timedOut
      ? new Error(`Claude Code run timed out after ${timeoutMs}ms.`)
      : new Error('Claude Code run was aborted.');
  }
}
