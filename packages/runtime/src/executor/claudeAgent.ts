import { ClaudeSession } from './claudeSession.js';
import { RetainedSessions, sessionBindingFingerprint, reportSession, type SessionRetention, type SessionObserver } from './sessionRetention.js';
import { attachmentFromToolResult, decisionSetFromToolResult } from '@lucidity/shared';
import { claudeUsage } from './usage.js';
import {
  findAgentCommand,
  parseAgentCommand,
  type AgentCommandOption,
} from '@lucidity/shared';
import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import {
  query,
  type Options,
  type Query,
  type SDKUserMessage,
  type AccountInfo,
  type SDKAssistantMessageError,
} from '@anthropic-ai/claude-agent-sdk';
import type { ProviderErrorKind } from '@lucidity/shared';
import { ProviderError } from './providerError.js';
import { stripUnsafeEnv } from './claudeCode.js';

// A turn that never got an HTTP response still arrives as `server_error`, with the failure only in
// its text: "API Error: Unable to connect to API (EPROTO)". Read the code from there.
const NETWORK_FAILURE = /\((?:EPROTO|ENOTFOUND|ECONNRESET|ECONNREFUSED|ECONNABORTED|ETIMEDOUT|EAI_AGAIN|EHOSTUNREACH|ENETUNREACH|EPIPE)\)|Unable to connect to API|Can.t reach the API server/;

export function claudeErrorKind(error: SDKAssistantMessageError | undefined, text?: string): ProviderErrorKind | undefined {
  if ((error === 'server_error' || error === 'unknown' || !error) && text && NETWORK_FAILURE.test(text)) return 'connection';
  switch (error) {
    case 'authentication_failed':
    case 'oauth_org_not_allowed':
    case 'verification_required':
    case 'cloud_credential_error': return 'sign_in';
    // Same as the wording check this replaces, which read rate limits as an exhausted allowance.
    case 'rate_limit':
    case 'billing_error': return 'usage_limit';
    case 'overloaded':
    case 'server_error': return 'busy';
    case 'model_not_found': return 'model_unavailable';
    default: return undefined;
  }
}
import { AsyncQueue } from './asyncQueue.js';
import { LiveTurns, SteeringDeliveryUnknown, TurnNotRunningError } from './liveTurns.js';
import { inheritsCodingIntegrations } from './integrations.js';
import type {
  AgentExecutor,
  ExecutorRunInput,
  SteeringOptions,
  ExecutorStreamEvent,
  ExecutorResult,
  ExecutorModel,
} from './types.js';

export const CLAUDE_AGENT_SDK_VERSION = '0.3.357';
const INTERACTIVE_TOOLS = ['AskUserQuestion', 'EnterPlanMode', 'ExitPlanMode'];
const WRITE_TOOLS = ['Bash', 'Write', 'Edit', 'NotebookEdit'];

export function claudeSubscriptionEnv(oauthToken?: string): NodeJS.ProcessEnv {
  const env = stripUnsafeEnv(process.env);
  for (const key of [
    'ANTHROPIC_API_KEY',
    'ANTHROPIC_AUTH_TOKEN',
    'ANTHROPIC_BASE_URL',
    'CLAUDE_CODE_USE_BEDROCK',
    'CLAUDE_CODE_USE_VERTEX',
    'CLAUDE_CODE_USE_FOUNDRY',
  ])
    delete env[key];
  if (oauthToken) env.CLAUDE_CODE_OAUTH_TOKEN = oauthToken;
  return env;
}

function message(
  input: Pick<ExecutorRunInput, 'userPrompt' | 'images'>,
  priority?: 'now',
): SDKUserMessage {
  return {
    type: 'user',
    uuid: randomUUID(),
    parent_tool_use_id: null,
    priority,
    message: {
      role: 'user',
      content: [
        ...(input.images ?? []).map((img) => ({
          type: 'image' as const,
          source: {
            type: 'base64' as const,
            media_type: img.mediaType as 'image/jpeg',
            data: img.dataBase64,
          },
        })),
        { type: 'text', text: input.userPrompt },
      ],
    },
  };
}

export function claudeAgentOptions(
  input: ExecutorRunInput,
  oauthToken?: string,
  configDirectory?: string,
): Options {
  if (input.isolateContext && (input.resume || input.permissionMode || input.readTools?.length || input.allowedTools?.length || (!input.noTools && !input.mcp)))
    throw new Error('Isolated context requires a fresh session with only explicit MCP tools.');
  if (
    input.effort &&
    !['low', 'medium', 'high', 'xhigh', 'max'].includes(input.effort)
  )
    throw new Error(`Unsupported Claude effort: ${input.effort}.`);
  const mcpServers = input.mcp && !input.noTools
    ? (
        JSON.parse(readFileSync(input.mcp.configPath, 'utf8')) as {
          mcpServers: Options['mcpServers'];
        }
      ).mcpServers
    : {};
  const env = { ...claudeSubscriptionEnv(oauthToken), ...input.env };
  if (configDirectory) {
    for (const key of ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR', 'ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'ANTHROPIC_BASE_URL', 'CLAUDE_CODE_USE_BEDROCK', 'CLAUDE_CODE_USE_VERTEX', 'CLAUDE_CODE_USE_FOUNDRY']) delete env[key];
    env.CLAUDE_CONFIG_DIR = configDirectory;
  }
  return {
    cwd: input.cwd,
    env: { ...env,
      ...(input.isolateContext ? { CLAUDE_CODE_DISABLE_AUTO_MEMORY: '1' } : {}) },
    model: input.model,
    // The SDK flag belongs to this query, participates in the session fingerprint,
    // and is never written to Claude's saved settings.
    ...(input.fastMode ? { settings: { fastMode: true } } : {}),
    effort: input.effort as Options['effort'],
    outputFormat: input.outputSchema ? { type: 'json_schema', schema: input.outputSchema } : undefined,
    resume: input.resume,
    sessionId: input.resume ? undefined : input.sessionId,
    systemPrompt: input.isolateContext ? (input.systemPrompt ?? 'Answer using only the supplied context.') : input.systemPrompt
      ? { type: 'preset', preset: 'claude_code', append: input.systemPrompt }
      : { type: 'preset', preset: 'claude_code' },
    includePartialMessages: true,
    extraArgs: { 'replay-user-messages': null },
    // Coding deliberately loads repo instructions. Companion sessions are isolated.
    settingSources:
      input.permissionMode && !input.readTools
        ? ['user', 'project', 'local']
        : [],
    strictMcpConfig: !inheritsCodingIntegrations(input),
    mcpServers,
    mcpServersDelivery: 'initialize',
    permissionMode: input.permissionMode ?? 'default',
    allowDangerouslySkipPermissions:
      input.permissionMode === 'bypassPermissions',
    allowedTools: [
      ...(input.readTools ?? []),
      ...(input.allowedTools ?? []),
      ...(input.mcp?.allowedTools ?? []),
    ],
    disallowedTools: [
      ...INTERACTIVE_TOOLS,
      ...(input.permissionMode ? [] : WRITE_TOOLS),
    ],
    // Do not allow a subagent to regain file/shell tools in a companion session.
    tools: input.readTools
      ? [
          ...input.readTools,
          ...(input.mcp ? ['ListMcpResources', 'ReadMcpResource'] : []),
        ]
      : input.permissionMode
        ? undefined
        : [
            'Read',
            'Glob',
            'Grep',
            'WebSearch',
            'WebFetch',
            ...(input.mcp ? ['ListMcpResources', 'ReadMcpResource'] : []),
          ],
    canUseTool: async (toolName, toolInput, ctx) => {
      if (ctx.signal.aborted)
        return { behavior: 'deny', message: 'Turn ended.' };
      const allowed =
        input.onApproval &&
        (await input.onApproval({
          id: ctx.toolUseID,
          toolName,
          toolInput,
          cwd: input.cwd,
        }));
      return allowed && !ctx.signal.aborted
        ? { behavior: 'allow', updatedInput: toolInput }
        : { behavior: 'deny', message: 'Permission was not granted.' };
    },
    ...(input.noTools ? { tools: [], allowedTools: [], mcpServers: {}, settingSources: [] } : {}),
    ...(input.isolateContext ? { persistSession: false, tools: [], settingSources: [] } : {}),
  };
}

/** Check resolved authentication after settings load, before sending any prompt. */
export function requireClaudeSubscription(account: AccountInfo): void {
  // The pinned CLI omits tokenSource/apiKeySource for a saved claude.ai login.
  // That branch reports a subscription label. API/Console credentials instead
  // report sources; an arbitrary non-empty token source is not proof of OAuth.
  const oauthSource = [
    'claude.ai',
    'oauth',
    'CLAUDE_CODE_OAUTH_TOKEN',
    'CLAUDE_CODE_OAUTH_TOKEN_FILE_DESCRIPTOR',
  ].includes(account.tokenSource ?? '');
  // The CLI builds the label from the plan name on the account, so a new plan needs no SDK
  // release. "Claude API" is its fallback for an account with no subscription.
  const label = account.subscriptionType ?? '';
  const subscription = /^Claude \S/i.test(label) && !/^Claude API$/i.test(label);
  if (
    account.apiProvider !== 'firstParty' ||
    (!oauthSource && !subscription) ||
    (account.tokenSource !== undefined && !oauthSource) ||
    (account.apiKeySource && !['none', 'oauth'].includes(account.apiKeySource))
  ) {
    throw new Error(
      'Claude needs subscription authentication. Sign in with Claude Code or configure an OAuth token; API-key billing is disabled.',
    );
  }
}

// The SDK already filters terminal-only commands. These additional commands either
// launch server-owned workflows or change process settings that Lucidity reapplies
// on the next turn. Keep those out until they can update Lucidity's own controls.
const CLIENT_OWNED_COMMANDS = new Set([
  'model', 'effort', 'config', 'fast', 'autocompact', 'mcp',
  '__remote-workflow', 'workflow-launch-exec', 'theme', 'terminal-setup',
]);

/** Include bundled, user, project, plugin and MCP commands advertised by this query. */
function chatCommands(
  commands: Awaited<ReturnType<Query['supportedCommands']>>,
): AgentCommandOption[] {
  return commands
    .filter((command) => !CLIENT_OWNED_COMMANDS.has(command.name) && !command.name.startsWith('__'))
    .map((command) => ({ ...command, acceptsArguments: true, clearsContext: command.name === 'clear' }));
}

/** The pinned SDK owns its matching native CLI; no PATH-selected Claude binary. */
export class ClaudeAgentExecutor implements AgentExecutor {
  readonly name = 'claude-agent-sdk';
  readonly strictResume = true;
  readonly recoveryCapability = 'completion-receipt';
  async inspect(): Promise<import('./types.js').ProviderInspection> {
    return { status: 'unsupported', reason: 'Claude SDK 0.3.337 history contains messages, not a durable run-completion receipt. Partial text cannot establish completion.' };
  }
  private readonly turns = new LiveTurns();
  /** Sessions whose turn was released while background jobs ran, until the next turn takes over. */
  private readonly parked = new Map<string, { session: ClaudeSession; cwd?: string; permissionMode?: string }>();
  private readonly sessions: RetainedSessions<ClaudeSession>;
  constructor(
    private readonly options: {
      configDirectory?: string;
      oauthToken?: string;
      sessionRetention?: SessionRetention;
      onSessionEvent?: SessionObserver;
      query?: typeof query;
      /** How long to wait for a closing loop after the last background task ends. */
      backgroundGraceMs?: number;
    } = {},
  ) {
    this.sessions = new RetainedSessions((s) => s.close(), (s) => s.isConnected, options.sessionRetention, options.onSessionEvent);
  }

  steeringState(requestId: string) { return this.turns.state(requestId); }
  steer(requestId: string, text: string, images?: ExecutorRunInput['images'], options?: SteeringOptions) {
    return this.turns.steer(requestId, text, images, options);
  }
  async interrupt(requestId: string) {
    return this.turns.interrupt(requestId);
  }
  async dispose() {
    await Promise.all([this.turns.dispose(), this.sessions.dispose()]);
    await Promise.all([...this.parked.values()].map(({ session }) => session.close()));
    this.parked.clear();
  }

  async account() {
    const incoming = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const active = (this.options.query ?? query)({ prompt: incoming, options: {
      ...claudeAgentOptions({ userPrompt: '' }, this.options.oauthToken, this.options.configDirectory), abortController,
    } });
    const timer = setTimeout(() => abortController.abort(), 15_000);
    try {
      const account = await active.accountInfo();
      requireClaudeSubscription(account);
      return account;
    } finally {
      clearTimeout(timer); incoming.end(); abortController.abort(); active.close(); await active.return();
    }
  }

  async usage() {
    const incoming = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const active = (this.options.query ?? query)({ prompt: incoming, options: {
      ...claudeAgentOptions({ userPrompt: '' }, this.options.oauthToken, this.options.configDirectory), abortController,
    } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          requireClaudeSubscription(await active.accountInfo());
          const read = active.usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET;
          if (typeof read !== 'function') return claudeUsage(null);
          return claudeUsage(await read.call(active, { skipBehaviors: true }));
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Claude usage is unavailable.')), 15_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      incoming.end();
      abortController.abort();
      active.close();
      await active.return();
    }
  }

  /** Start the SDK control channel without ever supplying an inference prompt. */
  async models(): Promise<ExecutorModel[]> {
    const incoming = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const active = (this.options.query ?? query)({
      prompt: incoming,
      options: {
        ...claudeAgentOptions({ userPrompt: '' }, this.options.oauthToken, this.options.configDirectory),
        abortController,
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          requireClaudeSubscription(await active.accountInfo());
          const models = await active.supportedModels();
          const status = models.some(model => model.supportsFastMode)
            ? await active.initializationResult() : undefined;
          const available = !status?.fast_mode_disabled_reason &&
            (status?.fast_mode_state === 'off' || status?.fast_mode_state === 'on');
          return models.map((model) => {
            // Some SDK catalogs give current aliases a bare family label.
            // The version used for family selection must come from that account's resolved ID.
            const version = /^claude-([a-z]+)-(\d+)-(\d+)(?:-\d{8})?$/.exec(model.resolvedModel ?? '');
            const label = version && model.displayName.toLowerCase() === version[1]
              ? `${model.displayName} ${version[2]}.${version[3]}`
              : model.displayName;
            return {
              ...(available && model.supportsFastMode && (model.resolvedModel ?? model.value) !== 'default'
                ? { supportsFastMode: true } : {}),
              id: model.value,
              label,
              description: model.description,
              resolvedId: model.resolvedModel,
              isDefault: model.value === 'default',
              efforts:
                model.supportsEffort === false
                  ? []
                  : (model.supportedEffortLevels ?? []),
            };
          });
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Claude model discovery timed out.')),
            15_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      incoming.end();
      abortController.abort();
      active.close();
      await active.return();
    }
  }

  async commands(input: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'> = {}): Promise<AgentCommandOption[]> {
    const incoming = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const active = (this.options.query ?? query)({
      prompt: incoming,
      options: {
        ...claudeAgentOptions({ ...input, userPrompt: '' }, this.options.oauthToken, this.options.configDirectory),
        abortController,
      },
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          requireClaudeSubscription(await active.accountInfo());
          return chatCommands(await active.supportedCommands());
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(
            () => reject(new Error('Command discovery timed out.')),
            15_000,
          );
        }),
      ]);
    } finally {
      clearTimeout(timer);
      incoming.end();
      abortController.abort();
      active.close();
      await active.return();
    }
  }

  async mcpStatus(input: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'> = {}): Promise<import('@lucidity/shared').AgentMcpServer[]> {
    const incoming = new AsyncQueue<SDKUserMessage>();
    const abortController = new AbortController();
    const active = (this.options.query ?? query)({ prompt: incoming, options: {
      ...claudeAgentOptions({ ...input, userPrompt: '' }, this.options.oauthToken, this.options.configDirectory), abortController,
    } });
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          requireClaudeSubscription(await active.accountInfo());
          const deadline = Date.now() + 12_000;
          let servers = await active.mcpServerStatus();
          while (servers.some(server => server.status === 'pending') && Date.now() < deadline && !abortController.signal.aborted) {
            await new Promise(resolve => setTimeout(resolve, 300));
            if (abortController.signal.aborted) break;
            servers = await active.mcpServerStatus();
          }
          return servers.map(server => ({ name: server.name.slice(0, 200), status: server.status,
            ...(server.tools ? { toolCount: server.tools.length } : {}),
          }));
        })(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('MCP discovery timed out.')), 20_000); }),
      ]);
    } finally {
      clearTimeout(timer); incoming.end(); abortController.abort(); active.close(); await active.return();
    }
  }

  async run(input: ExecutorRunInput): Promise<ExecutorResult> {
    for await (const event of this.runStream(input))
      if (event.type === 'done') return event;
    throw new Error('Claude ended without a result.');
  }

  async *runStream(
    input: ExecutorRunInput,
  ): AsyncIterable<ExecutorStreamEvent> {
    const command = parseAgentCommand(input.userPrompt);
    const fast = input.fastMode;
    if (fast && (command || fast.provider !== 'claude' || !input.model || fast.model !== input.model))
      throw new Error('Fast mode requires a regular turn on the selected Claude model.');
    if (command && !input.resume)
      throw new Error('Start a conversation before using commands.');
    if (command && input.images?.length)
      throw new Error('Send commands without image attachments.');
    let session: ClaudeSession | undefined;
    let reusable = false;
    let hadAmbientTasks = false;
    let commandOutput = '';
    let compacted = false;
    let compacting = false;
    let cleared = false;
    let assistantError: SDKAssistantMessageError | undefined;
    let commandName = command?.name;
    let active: Query | undefined;
    let ended = false;
    let ready = false;
    const pending = new Set<string>();
    const confirmations = new Map<string, { resolve: () => void; reject: (error: Error) => void }>();
    // Sub-agents and background commands outlive the loop that started them. The turn stays
    // open while any are live, and `carried` holds what Claude said before they reported back.
    let background = 0;
    let release: (() => void) | undefined;
    let releasing: Promise<void> | undefined;
    let released = false;
    let handedOff = false;
    let carriedCost: number | undefined;
    /** Set while Claude is idle and only background jobs keep the turn open. */
    const setWaiting = (waiting: boolean) => {
      if (waiting === !!release) return;
      if (waiting) {
        let resolve!: () => void;
        releasing = new Promise<void>((done) => { resolve = done; });
        release = resolve;
      } else release = releasing = undefined;
      input.onBackgroundWait?.(waiting ? () => {
        if (!release || ended || owner.controller.signal.aborted) return false;
        released = true;
        release();
        const held = session!;
        return () => {
          for (const [id, entry] of this.parked) if (entry.session === held) {
            this.parked.delete(id);
            void held.close();
          }
        };
      } : undefined);
    };
    const carried: string[] = [];
    let carriedSession = '';
    let grace: ReturnType<typeof setTimeout> | undefined;
    const endAfterGrace = () => {
      grace ??= setTimeout(() => session!.incoming.end(), this.options.backgroundGraceMs ?? 90_000);
    };
    let acknowledged = false;
    let answered = false;
    // Set once the model answers or a correction joins the turn. Until then a
    // connection failure leaves nothing done, so the whole message can run again.
    let started = false;
    let unreachable = false;
    const owner = this.turns.open(input, async (text, images, options) => {
      if (command)
        throw new Error(
          'Wait for the command to finish before sending a message.',
        );
      if (ended || !active || !ready)
        throw new TurnNotRunningError();
      const update = message({ userPrompt: text, images }, 'now');
      input.assertRoute?.();
      started = true;
      setWaiting(false);
      pending.add(update.uuid!);
      session!.send(update);
      if (!options?.requireProviderAck) return;
      // The SDK echoes the priority input with its original UUID. Enqueueing it
      // locally is enough for ordinary steering, but not for a permission change.
      const confirmation = new Promise<void>((resolve, reject) => {
        confirmations.set(update.uuid!, { resolve, reject });
      });
      const uncertain = () => confirmations.get(update.uuid!)?.reject(new SteeringDeliveryUnknown());
      const timer = setTimeout(uncertain, 60_000);
      timer.unref();
      owner.controller.signal.addEventListener('abort', uncertain, { once: true });
      try { await confirmation; }
      finally {
        clearTimeout(timer);
        owner.controller.signal.removeEventListener('abort', uncertain);
        confirmations.delete(update.uuid!);
      }
    }, { waitForReady: !command });
    const toolNames = new Map<string, string>();
    let initial = message(input);
    try {
      owner.check();
      const setupStarted = performance.now();
      if (!command) input.onProviderTiming?.('provider_setup_start');
      const options = claudeAgentOptions(input, this.options.oauthToken, this.options.configDirectory);
      const { resume: _resume, sessionId: _id, canUseTool: _approve, ...binding } = options;
      const fingerprint = sessionBindingFingerprint(binding);
      // A released turn's jobs live in this process, so its next turn keeps it even if
      // per-turn options differ. Closing it would kill the jobs and lose their report.
      const waiting = input.resume ? this.parked.get(input.resume) : undefined;
      const takeover = waiting && waiting.session.isConnected && !command && !fast && !input.outputSchema &&
        !input.isolateContext && waiting.cwd === input.cwd && waiting.permissionMode === input.permissionMode;
      if (takeover) this.parked.delete(input.resume!);
      session = takeover ? waiting.session : await this.sessions.take(input.resume);
      if (!takeover && session && session.fingerprint !== fingerprint) {
        await session.close();
        reportSession(this.options.onSessionEvent, { action: 'closed', sessionId: input.resume, reason: 'configuration' });
        session = undefined;
      }
      owner.check();
      input.assertRoute?.();
      const reused = !!session;
      if (session) session.bind(input, owner.controller.signal, options.canUseTool);
      else session = new ClaudeSession(this.options.query ?? query, options, fingerprint, input, owner.controller.signal);
      active = session.query;
      background = session.background;
      hadAmbientTasks = session.ambient;
      requireClaudeSubscription(await active.accountInfo());
      if (fast) {
        const status = await active.initializationResult();
        const model = (await active.supportedModels()).find(entry => (entry.resolvedModel ?? entry.value) === fast.model);
        if (!model?.supportsFastMode || status.fast_mode_disabled_reason || status.fast_mode_state !== 'on')
          throw new Error('Fast mode is unavailable for this Claude model or account. Turn Fast mode off and retry.');
      }
      if (!command) input.onProviderTiming?.('provider_ready');
      input.onExecutionSettings?.({ stage: 'runtime-confirmed', evidence: 'authenticated-provider-query',
        settings: { provider: 'claude', model: null, effort: null,
          provenance: { provider: 'provider-response', model: 'not-reported', effort: 'not-reported' } } });
      owner.check();
      input.onRecovery?.({ ...(session.pid ? { pid: session.pid } : {}),
        ...(session.sessionId ? { sessionId: session.sessionId } : {}), inspectionDisabled: !!command });
      if (session.sessionId) yield { type: 'session', sessionId: session.sessionId };
      reportSession(this.options.onSessionEvent, {
        action: reused ? 'reused' : input.resume ? 'resumed' : 'started',
        sessionId: session.sessionId ?? input.resume, durationMs: Math.round(performance.now() - setupStarted), requestId: input.requestId,
      });
      if (command) {
        const supported = findAgentCommand(
          chatCommands(await active.supportedCommands()),
          command.name,
        );
        if (!supported)
          throw new Error(
            `/${command.name} is not supported by Claude in Lucidity.`,
          );
        commandName = supported.name;
        initial = message({
          ...input,
          userPrompt: `/${commandName}${command.arguments ? ` ${command.arguments}` : ''}`,
        });
        yield { type: 'tool_call', name: `/${commandName}`, phase: 'start' };
      }
      input.onRecovery?.({ turnId: initial.uuid, inspectionDisabled: !!command });
      input.assertRoute?.();
      if (!command) input.onProviderTiming?.('inference_dispatch');
      session.send(initial);
      ready = true;
      owner.ready();
      for await (const event of session.events(() => releasing)) {
        owner.check();
        if (event.type === 'system' && event.subtype === 'background_tasks_changed') {
          session.ambient = hadAmbientTasks ||= event.tasks.some((task) => task.ambient);
          session.background = background = event.tasks.filter((task) => !task.ambient).length;
          if (!background) setWaiting(false);
          // Finished work normally starts another loop. If none follows (a task was stopped,
          // say), close the input so the query ends and the turn settles with what it has.
          if (!background && carried.length) endAfterGrace();
          continue;
        }
        if (grace) { clearTimeout(grace); grace = undefined; }
        // A background subagent's own messages carry its tool use id; Claude's do not.
        if ((event.type === 'system' && event.subtype === 'init') ||
            ((event.type === 'assistant' || event.type === 'stream_event' || event.type === 'user') && !event.parent_tool_use_id))
          setWaiting(false);
        if (event.type === 'system' && event.subtype === 'init') {
          session.sessionId = event.session_id;
          input.onExecutionSettings?.({ stage: 'runtime-confirmed', sessionId: event.session_id, evidence: 'system-init',
            settings: { provider: 'claude', model: event.model ?? null, effort: null,
              provenance: { provider: 'provider-response', model: event.model ? 'provider-response' : 'not-reported', effort: 'not-reported' } } });
          input.onRecovery?.({ sessionId: event.session_id });
          yield { type: 'session', sessionId: event.session_id };
        }
        if (
          event.type === 'system' &&
          event.subtype === 'local_command_output' &&
          command
        ) {
          commandOutput += event.content;
          yield { type: 'delta', text: event.content };
        }
        if (event.type === 'system' && event.subtype === 'status') {
          const active = event.status === 'compacting';
          if (active !== compacting) {
            compacting = active;
            yield { type: 'compaction', phase: active ? 'start' : 'end' };
          }
        }
        if (event.type === 'system' && event.subtype === 'api_retry') {
          // No HTTP status means no response came back at all, which is a connection problem.
          const kind = event.error_status === null ? 'connection' : claudeErrorKind(event.error);
          unreachable = kind === 'connection';
          yield { type: 'retry', attempt: event.attempt, maxRetries: event.max_retries, retryInMs: event.retry_delay_ms,
            ...(kind ? { kind } : {}), provider: 'claude' };
        }
        if (event.type === 'system' && event.subtype === 'compact_boundary') {
          compacted = true;
          if (compacting) {
            compacting = false;
            yield { type: 'compaction', phase: 'end' };
          }
        }
        if (event.type === 'conversation_reset') cleared = true;
        if (event.type === 'user' && event.uuid) {
          pending.delete(event.uuid);
          confirmations.get(event.uuid)?.resolve();
          acknowledged ||= event.uuid === initial.uuid;
        }
        if (event.type === 'assistant' && event.error) assistantError = event.error;
        else if (event.type === 'assistant' || (event.type === 'stream_event' && event.event.type !== 'message_start')) started = true;
        if (event.type === 'stream_event') {
          const e = event.event;
          if (e.type === 'content_block_delta' && e.delta.type === 'text_delta')
            yield { type: 'delta', text: e.delta.text };
          if (
            e.type === 'content_block_start' &&
            e.content_block.type === 'tool_use'
          ) {
            toolNames.set(e.content_block.id, e.content_block.name);
            yield {
              type: 'tool_call',
              name: e.content_block.name,
              phase: 'start',
              itemId: e.content_block.id,
            };
          }
        } else if (
          event.type === 'user' &&
          Array.isArray(event.message.content)
        ) {
          for (const block of event.message.content)
            if (block.type === 'tool_result') {
              const name = toolNames.get(block.tool_use_id);
              if (name === 'mcp__lucidity__attach_file' && !block.is_error) {
                const attachment = attachmentFromToolResult(block.content);
                if (attachment) yield { type: 'attachment', attachment };
              }
              if (name === 'mcp__lucidity__present_decisions' && !block.is_error) {
                const set = decisionSetFromToolResult(block.content);
                if (set) yield { type: 'decisions', set };
              }
              if (name) {
                yield { type: 'tool_call', name, phase: 'end', itemId: block.tool_use_id, outcome: block.is_error ? 'failed' : 'completed' };
                toolNames.delete(block.tool_use_id);
              }
            }
        } else if (event.type === 'result') {
          // A priority correction interrupts the old native loop before its own loop
          // starts. The pinned SDK reports this intermediate result before echoing
          // the queued correction. Drain it without turning it into a Lucidity terminal.
          if (pending.size && event.subtype === 'error_during_execution' &&
              event.errors.length === 1 &&
              event.errors[0] === '[ede_diagnostic] result_type=user last_content_type=n/a stop_reason=null') continue;
          if (event.subtype !== 'success' || event.is_error) {
            const failure = (event.subtype === 'success' ? event.result : event.errors.join('\n')) ||
              `Claude turn ended with ${event.subtype}.`;
            const kind = claudeErrorKind(assistantError, failure) ?? (unreachable && !started ? 'connection' : undefined);
            throw new ProviderError(failure, { kind, provider: 'claude', unstarted: kind === 'connection' && !started && !carried.length && !command });
          }
          // A late priority message may become a subsequent loop in this same SDK
          // query. Keep consuming until its echoed user message and result arrive.
          if (pending.size) continue;
          // A resumed session first reports background work that an earlier stopped turn left
          // behind. That loop has its own result, which is not the answer to this message.
          if (event.origin?.kind === 'task-notification' && !answered && !command && !input.outputSchema &&
              (!acknowledged || !event.result.trim())) {
            if (event.result.trim()) carried.push(event.result.trim());
            carriedSession = event.session_id;
            endAfterGrace();
            continue;
          }
          answered = true;
          // Closing the query now would kill the work still running, and its report would
          // never reach the phone. Claude continues in a later loop of this same query.
          if (background > 0 && !input.outputSchema && !command) {
            if (event.result.trim()) carried.push(event.result.trim());
            carriedSession = event.session_id;
            carriedCost = event.total_cost_usd;
            setWaiting(true);
            continue;
          }
          if (input.outputSchema && event.structured_output === undefined)
            throw new Error('Claude did not return the requested structured result.');
          ended = true;
          session.sessionId = event.session_id;
          // Initialization reports the state at query creation. Start a fresh query for
          // each Fast turn so the next turn cannot inherit its flag or stale status.
          reusable = !fast && !command && !hadAmbientTasks && !input.isolateContext && !input.outputSchema;
          const costUsd = Math.max(0, event.total_cost_usd - session.totalCostUsd);
          session.totalCostUsd = event.total_cost_usd;
          session.detach();
          if (command)
            yield { type: 'tool_call', name: `/${commandName}`, phase: 'end' };
          yield {
            type: 'done',
            text:
              (input.outputSchema ? JSON.stringify(event.structured_output) : '') ||
              [...carried, event.result.trim()].filter(Boolean).join('\n\n') ||
              commandOutput.trim() ||
              (compacted
                ? 'Conversation compacted. You can continue here.'
                : cleared
                  ? 'Context cleared. Earlier messages remain in this chat, but future replies start with empty context.'
                  : command
                    ? `/${commandName} completed.`
                    : ''),
            sessionId: event.session_id,
            costUsd,
          };
          return;
        }
      }
      owner.check();
      if (released) {
        ended = true;
        setWaiting(false);
        const costUsd = carriedCost === undefined ? undefined : Math.max(0, carriedCost - session.totalCostUsd);
        session.totalCostUsd = carriedCost ?? session.totalCostUsd;
        session.sessionId = carriedSession;
        session.detach();
        this.parked.set(carriedSession, { session, cwd: input.cwd, permissionMode: input.permissionMode });
        handedOff = true;
        yield { type: 'done', text: carried.join('\n\n'), sessionId: carriedSession, costUsd };
        return;
      }
      if (carried.length) {
        ended = true;
        yield { type: 'done', text: carried.join('\n\n'), sessionId: carriedSession };
        return;
      }
      throw new Error('Claude disconnected before completing the turn.');
    } catch (error) {
      // The SDK can reject with a plain process error when our controller aborts.
      // Preserve the shared cancellation/timeout contract for daemon callers.
      owner.check();
      if (unreachable && !started && !carried.length && !command && !(error instanceof ProviderError)) {
        const failure = error instanceof Error ? error.message : String(error);
        throw new ProviderError(failure, { kind: 'connection', provider: 'claude', unstarted: true });
      }
      throw error;
    } finally {
      ended = true;
      for (const confirmation of confirmations.values()) confirmation.reject(new SteeringDeliveryUnknown());
      setWaiting(false);
      clearTimeout(grace);
      try {
        // Stop before this turn took over still stops the jobs it was about to inherit.
        const orphan = owner.controller.signal.aborted && input.resume ? this.parked.get(input.resume) : undefined;
        if (orphan) {
          this.parked.delete(input.resume!);
          await orphan.session.close();
        }
        if (!handedOff) {
          if (session && reusable && session.sessionId && !owner.controller.signal.aborted) {
            session.idle();
            await this.sessions.keep(session.sessionId, session);
          } else await session?.close();
        }
      } finally { owner.close(); }
    }
  }
}
