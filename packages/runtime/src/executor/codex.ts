import { reportSession, type SessionRetention, type SessionObserver } from './sessionRetention.js';
import { attachmentFromToolResult, decisionSetFromToolResult } from '@lucidity/shared';
import { codexUsage } from './usage.js';
import {
  parseAgentCommand,
  findAgentCommand,
  type AgentCommandOption,
} from '@lucidity/shared';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { dirname } from 'node:path';
import {
  CodexRpc,
  initializeCodex,
  checkCodexAccount,
  type CodexConnection,
  type RpcMessage,
} from './codexRpc.js';
import { TurnNotRunningError, LiveTurns, abortError } from './liveTurns.js';
import { inheritsCodingIntegrations } from './integrations.js';
import {
  CodexSessions,
  codexBindingFingerprint,
  type CodexThread,
} from './codexSessions.js';
import type {
  AgentExecutor,
  ExecutionGuards,
  ExecutorRunInput,
  SteeringOptions,
  ExecutorStreamEvent,
  ExecutorModel,
  ExecutorResult,
  ProviderRunRef,
  ProviderInspection,
} from './types.js';
import type { ThreadStartParams } from './codexProtocol/v2/ThreadStartParams.js';
import type { ThreadResumeParams } from './codexProtocol/v2/ThreadResumeParams.js';
import type { TurnStartParams } from './codexProtocol/v2/TurnStartParams.js';
import type { TurnSteerParams } from './codexProtocol/v2/TurnSteerParams.js';
import type { ModelListResponse } from './codexProtocol/v2/ModelListResponse.js';
import type { UserInput } from './codexProtocol/v2/UserInput.js';
import type { ReviewStartParams } from './codexProtocol/v2/ReviewStartParams.js';
import type { ThreadSetNameParams } from './codexProtocol/v2/ThreadSetNameParams.js';
import type { GetAccountRateLimitsResponse } from './codexProtocol/v2/GetAccountRateLimitsResponse.js';
import type { SkillsListResponse } from './codexProtocol/v2/SkillsListResponse.js';
import type { ThreadReadResponse } from './codexProtocol/v2/ThreadReadResponse.js';
import type { ThreadReadParams } from './codexProtocol/v2/ThreadReadParams.js';
import { codexTurnError, codexErrorKind } from './codexErrors.js';
import { ProviderError } from './providerError.js';
import type { TurnError } from './codexProtocol/v2/TurnError.js';

// App-server does not persist an empty thread until its first turn. Keep a durable
// reset marker in Lucidity's provider session envelope until that turn starts.
const EMPTY_SESSION_PREFIX = 'lucidity-codex-empty:';
const isEmptySession = (id?: string) =>
  id?.startsWith(EMPTY_SESSION_PREFIX) ?? false;

function userInput(
  input: Pick<ExecutorRunInput, 'userPrompt' | 'images'>,
): UserInput[] {
  return [
    ...(input.images ?? []).map((image) => ({
      type: 'image' as const,
      url: `data:${image.mediaType};base64,${image.dataBase64}`,
    })),
    { type: 'text', text: input.userPrompt, text_elements: [] },
  ];
}

/** Keep coding integrations; isolate companion and scoped runs. */
export function codexRunConfig(
  input: ExecutorRunInput,
  inherited: Record<string, unknown>,
): NonNullable<ThreadStartParams['config']> {
  const inheritIntegrations = inheritsCodingIntegrations(input);
  const config: NonNullable<ThreadStartParams['config']> = {
    'features.shell_tool': !!input.permissionMode && !input.noTools,
    ...(!inheritIntegrations ? { 'features.apps': false, 'features.plugins': false } : {}),
    'features.multi_agent': false,
    'features.multi_agent_v2': false,
    // These native capabilities still need their own Lucidity interaction support.
    'features.browser_use': false,
    'features.browser_use_external': false,
    'features.browser_use_full_cdp_access': false,
    'features.computer_use': false,
    'features.in_app_browser': false,
    'features.image_generation': false,
    'features.code_mode': false,
    'features.code_mode_host': false,
    'features.code_mode_only': false,
    'features.skill_mcp_dependency_install': false,
    'features.workspace_dependencies': false,
    'features.hooks':
      !!input.permissionMode &&
      input.permissionMode !== 'plan' &&
      !input.noTools,
    model_provider: 'openai',
  };
  // config/read expands optional fields to null; those cannot round-trip to TOML.
  // Preserve coding server policy and transport, omitting absent optional fields.
  const serversConfig: Record<
    string,
    {
      [
        key: string
      ]: import('./codexProtocol/serde_json/JsonValue.js').JsonValue;
    }
  > = {};
  for (const [name, raw] of Object.entries(
    (inherited.mcp_servers ?? {}) as Record<string, Record<string, unknown>>,
  )) {
    serversConfig[name] = inheritIntegrations
      ? JSON.parse(JSON.stringify(raw, (_key, value) => value ?? undefined))
      : typeof raw.url === 'string'
        ? { url: raw.url, enabled: false }
        : {
            command:
              typeof raw.command === 'string' ? raw.command : process.execPath,
            enabled: false,
          };
  }
  config.mcp_servers = serversConfig;
  if (input.readTools)
    config.web_search = input.readTools.includes('WebSearch')
      ? 'live'
      : 'disabled';
  if (!inheritIntegrations) {
    config.plugins = Object.fromEntries(
      Object.keys((inherited.plugins ?? {}) as object).map((name) => [
        name,
        { enabled: false },
      ]),
    );
  }
  if (input.noTools) config.web_search = 'disabled';
  if (input.isolateContext) {
    if (input.resume || input.permissionMode || input.readTools?.length || input.allowedTools?.length || (!input.noTools && !input.mcp))
      throw new Error('Isolated context requires a fresh session with only explicit MCP tools.');
    Object.assign(config, {
      web_search: 'disabled',
      project_doc_max_bytes: 0,
      'memories.use_memories': false,
      'memories.generate_memories': false,
      'tools.view_image': false,
      'features.apply_patch_freeform': false,
      developer_instructions: input.systemPrompt ?? 'Answer using only the supplied context.',
    });
  }
  if (input.mcp && !input.noTools) {
    const servers = JSON.parse(readFileSync(input.mcp.configPath, 'utf8'))
      .mcpServers as Record<
      string,
      {
        command?: string;
        args?: string[];
        env?: Record<string, string>;
        type?: string;
        url?: string;
        headers?: Record<string, string>;
      }
    >;
    for (const [name, server] of Object.entries(servers)) {
      const prefix = `mcp__${name}__`;
      const allowed = (input.mcp.allowedTools ?? [])
        .filter((tool) => tool.startsWith(prefix))
        .map((tool) => tool.slice(prefix.length));
      if (!allowed.length) continue;
      if (allowed.some((tool) => tool.includes('*') && tool !== '*'))
        throw new Error('Unsupported MCP tool pattern for Codex.');
      serversConfig[name] = {
        ...(server.url
          ? {
              url: server.url,
              ...(server.headers ? { http_headers: server.headers } : {}),
            }
          : {
              command: server.command!,
              ...(server.args ? { args: server.args } : {}),
              ...(server.env ? { env: server.env } : {}),
            }),
        enabled: true,
        required: true,
        default_tools_approval_mode: 'approve',
        ...(allowed.includes('*') ? {} : { enabled_tools: allowed }),
      };
    }
  }
  return config;
}

// Only the bundled Fast tier is eligible. Never pass caller-provided tier IDs.
const FAST_TIER = 'priority';

async function codexModels(rpc: CodexConnection) {
  const models: ModelListResponse['data'] = [];
  let cursor: string | null = null;
  do {
    const page: ModelListResponse = await rpc.request('model/list', { cursor, limit: 100 });
    models.push(...page.data);
    cursor = page.nextCursor;
  } while (cursor);
  return models;
}

function supportsFast(model: ModelListResponse['data'][number]) {
  return model.serviceTiers?.some(tier => tier.id === FAST_TIER);
}

export class CodexExecutor implements AgentExecutor {
  readonly name = 'codex-app-server';
  readonly strictResume = true;
  readonly recoveryCapability = 'native-turn';
  private readonly turns = new LiveTurns();
  private readonly sessions: CodexSessions;
  constructor(
    private readonly options: {
      home?: string;
      command?: string;
      sessionRetention?: SessionRetention;
      onSessionEvent?: SessionObserver;
      connect?: (cwd?: string, env?: Record<string, string>) => CodexConnection;
    } = {},
  ) {
    this.sessions = new CodexSessions(options.sessionRetention?.maxIdleSessions, options.sessionRetention?.idleTtlMs, options.onSessionEvent);
  }
  private connect(cwd?: string, env?: Record<string, string>) {
    if (this.options.home) {
      env = { ...env, CODEX_HOME: this.options.home };
      for (const key of ['CODEX_ACCESS_TOKEN', 'OPENAI_ACCESS_TOKEN', 'CODEX_AUTH_JSON', 'CODEX_SQLITE_HOME', 'OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL']) delete env[key];
    }
    return (
      this.options.connect?.(cwd, env) ?? new CodexRpc(this.options.command, cwd, env)
    );
  }
  async inspect(ref: ProviderRunRef, options: ExecutionGuards & { cwd?: string; timeoutMs?: number } = {}): Promise<ProviderInspection> {
    if (!ref.sessionId || !ref.turnId || ref.inspectionDisabled)
      return { status: 'unsupported', reason: 'No inspectable native Codex turn was recorded.' };
    const rpc = this.connect(options.cwd);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async (): Promise<ProviderInspection> => {
          await initializeCodex(rpc, false, !!options.assertCodexIdentity);
          await checkCodexAccount(rpc, options.assertCodexIdentity, {
            assertRoute: options.assertRoute, workspaceRequired: options.codexWorkspaceRequired,
          });
          const { thread } = await rpc.request<ThreadReadResponse>('thread/read', {
            threadId: ref.sessionId!, includeTurns: true,
          } satisfies ThreadReadParams);
          if (thread.id !== ref.sessionId || thread.status?.type === 'active')
            return { status: 'unknown', reason: 'Codex history does not identify an inactive matching thread.' };
          const turn = thread.turns?.find((turn) => turn.id === ref.turnId);
          if (!turn || turn.status !== 'completed' || turn.itemsView !== 'full')
            return { status: 'unknown', reason: 'Codex has no complete result for this exact turn.' };
          const answer = [...turn.items].reverse().find((item) => item.type === 'agentMessage' && item.phase !== 'commentary');
          if (!answer || answer.type !== 'agentMessage' || typeof answer.text !== 'string')
            return { status: 'unknown', reason: 'The completed turn has no retained final answer.' };
          return { status: 'completed', result: { text: answer.text.trim(), sessionId: thread.id } };
        })(),
        new Promise<ProviderInspection>((resolve) => {
          timer = setTimeout(() => resolve({ status: 'unknown', reason: 'Codex history inspection timed out.' }), Math.min(options.timeoutMs ?? 10_000, 30_000));
        }),
      ]);
    } catch {
      return { status: 'unknown', reason: 'Codex history is unavailable or unreadable with the installed runtime.' };
    } finally {
      clearTimeout(timer);
      await rpc.close();
    }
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
  }

  async usage({ verifyCodex }: import('./usage.js').UsageOptions = {}) {
    const rpc = this.connect();
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          await initializeCodex(rpc, !verifyCodex, !!verifyCodex);
          const verify = async () => {
            if (!verifyCodex) return;
            const auth = await rpc.request<{
              account?: { type: string; email?: unknown } | null;
              workspaceRouting?: { chatgptAccountId?: unknown };
            }>('account/read', { refreshToken: false }).catch(() => undefined);
            verifyCodex(auth?.workspaceRouting?.chatgptAccountId,
              auth?.account?.type === 'chatgpt' ? auth.account.email : undefined);
          };
          await verify();
          const limits = await rpc.request('account/rateLimits/read', {});
          await verify();
          return codexUsage(limits);
        })(),
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new Error('Codex usage is unavailable.')), 15_000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
      await rpc.close();
    }
  }

  async models(): Promise<ExecutorModel[]> {
    const rpc = this.connect();
    try {
      await initializeCodex(rpc);
      return (await codexModels(rpc)).map(model => ({
        id: model.model,
        label: model.displayName,
        description: model.description,
        isDefault: model.isDefault,
        defaultEffort: model.defaultReasoningEffort,
        ...(supportsFast(model) ? { supportsFastMode: true } : {}),
        ...(model.upgrade ? { upgrade: model.upgrade } : {}),
        efforts: model.supportedReasoningEfforts.map(effort => effort.reasoningEffort),
      }));
    } finally {
      await rpc.close();
    }
  }

  async mcpStatus(input: ExecutionGuards & Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'> = {}): Promise<import('@lucidity/shared').AgentMcpServer[]> {
    const rpc = this.connect(input.cwd);
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      return await Promise.race([
        (async () => {
          await initializeCodex(rpc, false, !!input.assertCodexIdentity);
          const accountCheck = { assertRoute: input.assertRoute, workspaceRequired: input.codexWorkspaceRequired };
          await checkCodexAccount(rpc, input.assertCodexIdentity, accountCheck);
          const inherited = await rpc.request<{ config: Record<string, unknown> }>('config/read', { includeLayers: false, cwd: input.cwd });
          if (input.assertCodexIdentity) await checkCodexAccount(rpc, input.assertCodexIdentity, accountCheck);
          // An ephemeral thread loads the same integrations without sending a prompt or changing the user's session.
          const { thread } = await rpc.request<{ thread: { id: string } }>('thread/start', {
            ephemeral: true, cwd: input.cwd, approvalPolicy: 'never', sandbox: 'read-only',
            config: codexRunConfig({ ...input, userPrompt: '' }, inherited.config),
          });
          const servers: import('@lucidity/shared').AgentMcpServer[] = [];
          let cursor: string | null = null;
          const seen = new Set<string>();
          do {
            const page: { data: Array<{ name: string; runtimeStatus?: string | null; tools?: Record<string, unknown>; toolsError?: string | null; authStatus?: string }>; nextCursor: string | null } =
              await rpc.request('mcpServerStatus/list', { threadId: thread.id, detail: 'toolsAndAuthOnly', cursor, limit: 100 });
            for (const server of page.data) {
              const status = server.runtimeStatus;
              servers.push({ name: server.name.slice(0, 200),
                status: status === 'connected' ? 'connected'
                  : status === 'authenticationRequired' || server.authStatus === 'notLoggedIn' ? 'needs-auth'
                  : status === 'disabled' ? 'disabled'
                  : status === 'failed' || status === 'cancelled' || server.toolsError ? 'failed'
                  : status === 'starting' || status === 'notStarted' ? 'pending' : 'unknown',
                ...(server.tools && !server.toolsError ? { toolCount: Object.keys(server.tools).length } : {}),
              });
            }
            cursor = page.nextCursor;
            if (cursor && (seen.has(cursor) || servers.length >= 1000)) throw new Error('MCP discovery returned too many results.');
            if (cursor) seen.add(cursor);
          } while (cursor);
          return servers;
        })(),
        new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('MCP discovery timed out.')), 20_000); }),
      ]);
    } finally { clearTimeout(timer); await rpc.close(); }
  }

  async commands(
    input: Pick<ExecutorRunInput, 'cwd' | 'permissionMode'> = {},
  ): Promise<AgentCommandOption[]> {
    return [
      {
        name: 'compact',
        description: 'Summarize older messages to free up context.',
        argumentHint: '',
      },
      {
        name: 'new',
        aliases: ['clear'],
        description:
          'Start fresh context while keeping earlier messages visible.',
        argumentHint: '',
        clearsContext: true,
      },
      {
        name: 'status',
        description: 'Show the model, workspace and account limits.',
        argumentHint: '',
      },
      {
        name: 'rename',
        description: 'Rename the provider conversation.',
        argumentHint: '<name>',
      },
      ...(input.cwd && input.permissionMode
        ? [
            {
              name: 'review',
              description:
                'Review uncommitted changes or give review instructions.',
              argumentHint: '[instructions]',
            },
            {
              name: 'skills',
              description: 'List skills available in this workspace.',
              argumentHint: '',
            },
          ]
        : []),
    ];
  }

  async run(input: ExecutorRunInput): Promise<ExecutorResult> {
    for await (const event of this.runStream(input))
      if (event.type === 'done') return event;
    throw new Error('Codex ended without a result.');
  }

  async *runStream(
    input: ExecutorRunInput,
  ): AsyncIterable<ExecutorStreamEvent> {
    if (input.signal?.aborted) throw abortError();
    let command = parseAgentCommand(input.userPrompt);
    const fast = input.fastMode;
    if (fast && (command || fast.provider !== 'codex' || !input.model || fast.model !== input.model))
      throw new Error('Fast mode requires a regular turn on the selected Codex model.');
    if (command) {
      const supported = findAgentCommand(
        await this.commands(input),
        command.name,
      );
      if (!supported)
        throw new Error(
          `/${command.name} is not supported by Codex in Lucidity.`,
        );
      if (!input.resume)
        throw new Error('Start a conversation before using commands.');
      if (
        (!supported.argumentHint && command.arguments) ||
        input.images?.length
      )
        throw new Error(
          `/${supported.name} does not accept ${input.images?.length ? 'images' : 'arguments'} with Codex.`,
        );
      if (supported.name === 'rename' && !command.arguments)
        throw new Error('Enter a name after /rename.');
      command = { ...command, name: supported.name };
    }
    if (command?.name === 'new') {
      const sessionId = `${EMPTY_SESSION_PREFIX}${randomUUID()}`;
      yield { type: 'session', sessionId };
      yield {
        type: 'done',
        text: 'Context cleared. Earlier messages remain visible here.',
        sessionId,
      };
      return;
    }
    if (isEmptySession(input.resume) && command?.name === 'compact') {
      yield {
        type: 'done',
        text: 'Not enough messages to compact.',
        sessionId: input.resume,
      };
      return;
    }
    if (isEmptySession(input.resume) && command?.name === 'rename')
      throw new Error(
        'Send a message in the new conversation before renaming it.',
      );
    let threadId = '';
    let turnId = '';
    let ended = false;
    let rpc: CodexConnection | undefined;
    let thread: CodexThread | undefined;
    let fingerprint = '';
    let reusable = false;
    let started = false;
    let releasing = false;
    let release: ReturnType<typeof setTimeout> | undefined;
    const owner = this.turns.open(input, async (text, images) => {
      if (command)
        throw new Error(
          'Wait for the command to finish before sending a message.',
        );
      if (!rpc || !turnId || ended)
        throw new TurnNotRunningError();
      const params: TurnSteerParams = {
        threadId,
        expectedTurnId: turnId,
        input: userInput({ userPrompt: text, images }),
      };
      if (input.assertCodexIdentity) await checkCodexAccount(rpc, input.assertCodexIdentity, accountCheck);
      owner.check();
      if (ended) throw new TurnNotRunningError();
      started = true;
      await rpc.request('turn/steer', params);
    }, { waitForReady: !command });
    const accountCheck = { signal: owner.controller.signal, assertRoute: input.assertRoute,
      workspaceRequired: input.codexWorkspaceRequired };
    let remainingReadRetries = 1;
    const beforeWork = { ...accountCheck, retry: () => remainingReadRetries-- > 0 };
    const abort = () => {
      const active = rpc;
      if (!active) return;
      if (turnId && !ended) {
        void active
          .request('turn/interrupt', { threadId, turnId })
          .catch(() => {})
          .finally(() => active.close());
        const timer = setTimeout(() => active.close(), 1000);
        timer.unref();
      } else active.close();
    };
    owner.controller.signal.addEventListener('abort', abort, { once: true });
    const onRequest = async (request: RpcMessage) => {
      const p = request.params ?? {};
      if (
        ended ||
        owner.controller.signal.aborted ||
        p.threadId !== threadId ||
        p.turnId !== turnId
      )
        return { decision: 'decline' };
      if (
        request.method === 'item/commandExecution/requestApproval' ||
        request.method === 'item/fileChange/requestApproval'
      ) {
        const allowed =
          !!input.permissionMode &&
          input.permissionMode !== 'plan' &&
          !!input.onApproval &&
          (await input.onApproval({
            id: String(request.id),
            toolName: request.method.includes('commandExecution')
              ? 'Shell'
              : 'Edit files',
            toolInput: p,
            cwd: input.cwd,
          }));
        if (allowed && rpc && !ended && input.assertCodexIdentity)
          await checkCodexAccount(rpc, input.assertCodexIdentity, accountCheck);
        return {
          decision:
            allowed && !ended && !owner.controller.signal.aborted
              ? 'accept'
              : 'decline',
        };
      }
      // Unsupported interactive requests fail closed; never implicitly widen access.
      if (request.method === 'item/permissions/requestApproval')
        return { permissions: {}, scope: 'turn' };
      if (request.method === 'item/tool/requestUserInput')
        return { answers: {} };
      if (request.method === 'mcpServer/elicitation/request')
        return { action: 'decline', content: null };
      return { decision: 'decline' };
    };
    try {
      owner.check();
      const setupStarted = performance.now();
      if (!command) input.onProviderTiming?.('provider_setup_start');
      const pooled = await this.sessions.take(input.resume);
      rpc = pooled?.rpc ?? this.connect(input.cwd, input.env);
      input.onRecovery?.({ pid: rpc.pid, inspectionDisabled: !!command });
      rpc.onRequest = onRequest;
      owner.check();
      if (!pooled) await initializeCodex(rpc, false, !!input.assertCodexIdentity);
      await checkCodexAccount(rpc, input.assertCodexIdentity, beforeWork);
      const inherited = await rpc.request<{ config: Record<string, unknown> }>(
        'config/read',
        { includeLayers: false, cwd: input.cwd },
      );
      const params: ThreadStartParams = {
        ...(input.isolateContext ? { ephemeral: true, baseInstructions: 'You are Lucid. Use the supplied context and explicitly connected tools to fulfill the invoking user\'s request.' } : {}),
        cwd: input.cwd,
        model: input.model,
        modelProvider: 'openai',
        approvalPolicy:
          input.permissionMode === 'bypassPermissions'
            ? 'never'
            : input.permissionMode && input.permissionMode !== 'plan'
              ? 'on-request'
              : 'never',
        // Apply the daemon's Auto mode on both new and resumed threads instead
        // of overriding it with a human reviewer on every turn.
        approvalsReviewer:
          input.permissionMode === 'auto' ? 'auto_review' : 'user',
        sandbox:
          input.permissionMode === 'bypassPermissions'
            ? 'danger-full-access'
            : input.permissionMode && input.permissionMode !== 'plan'
              ? 'workspace-write'
              : 'read-only',
        developerInstructions: input.systemPrompt,
        config: codexRunConfig(input, inherited.config),
      };
      if (input.isolateContext) {
        const catalog = await rpc.request<SkillsListResponse>('skills/list', { cwds: [input.cwd], forceReload: true });
        params.config!['skills.config'] = catalog.data.flatMap((entry) => entry.skills.map((skill) => ({
          path: dirname(skill.path), enabled: false,
        })));
      }
      fingerprint = codexBindingFingerprint({ params, env: input.env });
      if (pooled && pooled.fingerprint !== fingerprint) {
        // Permissions, MCP tools, model, cwd or instructions changed. A new transport
        // resumes only after the old owner has fully exited.
        await rpc.close();
        reportSession(this.options.onSessionEvent, { action: 'closed', sessionId: input.resume, reason: 'configuration' });
        owner.check();
        rpc = this.connect(input.cwd, input.env);
        input.onRecovery?.({ pid: rpc.pid });
        rpc.onRequest = onRequest;
        await initializeCodex(rpc, false, !!input.assertCodexIdentity);
      }
      if (pooled ? pooled.fingerprint !== fingerprint : input.assertCodexIdentity)
        await checkCodexAccount(rpc, input.assertCodexIdentity, beforeWork);
      owner.check();
      thread =
        pooled?.fingerprint === fingerprint
          ? pooled.thread
          : input.resume && !isEmptySession(input.resume)
            ? await rpc.request<CodexThread>('thread/resume', {
                ...params,
                threadId: input.resume,
              } satisfies ThreadResumeParams)
            : await rpc.request<CodexThread>('thread/start', params);
      threadId = thread.thread.id;
      reportSession(this.options.onSessionEvent, {
        action: pooled?.fingerprint === fingerprint ? 'reused' : input.resume && !isEmptySession(input.resume) ? 'resumed' : 'started',
        sessionId: threadId, durationMs: Math.round(performance.now() - setupStarted), requestId: input.requestId,
      });
      input.onRecovery?.({ sessionId: threadId });
      const retained = pooled?.fingerprint === fingerprint;
      // A retained thread object predates this turn and may no longer describe its settings.
      const reportedModel = retained ? null : thread.model ?? null;
      const reportedEffort = retained || input.effort ? null : thread.reasoningEffort ?? null;
      input.onExecutionSettings?.({ stage: 'runtime-confirmed', sessionId: threadId,
        evidence: retained ? 'retained-connection-no-new-settings-response' : 'thread-start-or-resume-response',
        settings: { provider: 'codex', model: reportedModel, effort: reportedEffort,
          provenance: { provider: 'provider-response', model: reportedModel ? 'provider-response' : 'not-reported',
            effort: input.effort ? 'turn-override-not-echoed' : reportedEffort ? 'provider-response' : 'not-reported' } } });
      const sessionId =
        isEmptySession(input.resume) &&
        command &&
        ['status', 'skills'].includes(command.name)
          ? input.resume!
          : threadId;
      // Publish affinity before tools run, so an interrupted first turn can resume safely.
      yield { type: 'session', sessionId };
      // These controls finish with their RPC response and never start an inference turn.
      if (command && ['status', 'rename', 'skills'].includes(command.name)) {
        yield { type: 'tool_call', name: `/${command.name}`, phase: 'start' };
        if (input.assertCodexIdentity) await checkCodexAccount(rpc, input.assertCodexIdentity, beforeWork);
        owner.check();
        let text = '';
        if (command.name === 'rename') {
          await rpc.request('thread/name/set', {
            threadId,
            name: command.arguments,
          } satisfies ThreadSetNameParams);
          text = `Conversation renamed to ${command.arguments}.`;
        }
        if (command.name === 'status') {
          const limits = await rpc.request<GetAccountRateLimitsResponse>(
            'account/rateLimits/read',
            {},
          );
          const buckets = limits.rateLimitsByLimitId
            ? Object.values(limits.rateLimitsByLimitId).filter(Boolean)
            : [limits.rateLimits];
          text = [
            `Model: ${thread.model ?? input.model ?? 'Provider default'}`,
            `Effort: ${input.effort ?? thread.reasoningEffort ?? 'Provider default'}`,
            `Workspace: ${thread.cwd ?? input.cwd ?? 'Default'}`,
            ...buckets.flatMap((bucket) =>
              [bucket?.primary, bucket?.secondary].flatMap((window) =>
                window
                  ? [
                      `${bucket?.limitName ?? 'Usage'} (${window.windowDurationMins ? `${window.windowDurationMins} min` : 'window'}): ${window.usedPercent}% used${window.resetsAt ? `; resets ${new Date(window.resetsAt * 1000).toISOString()}` : ''}`,
                    ]
                  : [],
              ),
            ),
          ].join('\n');
        }
        if (command.name === 'skills') {
          const result = await rpc.request<SkillsListResponse>('skills/list', {
            cwds: [input.cwd!],
            forceReload: true,
          });
          text =
            result.data
              .flatMap((entry) => [
                ...entry.skills
                  .filter((skill) => skill.enabled)
                  .map((skill) => `- $${skill.name}: ${skill.description}`),
                ...entry.errors.map(
                  (error) => `Could not load skill: ${error.message}`,
                ),
              ])
              .join('\n') || 'No skills are available in this workspace.';
        }
        owner.check();
        ended = true;
        yield { type: 'tool_call', name: `/${command.name}`, phase: 'end' };
        yield { type: 'done', text, sessionId };
        return;
      }
      if (fast) {
        // The router's catalog may be cached. Check this connection, including retained threads.
        const model = (await codexModels(rpc)).find(entry => entry.model === fast.model);
        if (!model || !supportsFast(model) || (reportedModel && reportedModel !== fast.model))
          throw new Error('Fast mode is unavailable for this Codex model.');
      }
      if (!command) input.onProviderTiming?.('provider_ready');
      const start: TurnStartParams = {
        ...(fast ? { serviceTierForTurn: FAST_TIER } : {}),
        threadId,
        input: userInput(input),
        model: input.model,
        effort: input.effort as TurnStartParams['effort'],
        outputSchema: input.outputSchema as TurnStartParams['outputSchema'],
      };
      if (command?.name === 'compact' || command?.name === 'review') {
        yield { type: 'tool_call', name: command.name === 'compact' ? 'Compact conversation' : '/review', phase: 'start' };
      }
      // The consumer can pause at either yield before the prompt leaves this process.
      if (input.assertCodexIdentity) await checkCodexAccount(rpc, input.assertCodexIdentity, beforeWork);
      owner.check();
      if (command?.name === 'compact') {
        await rpc.request('thread/compact/start', { threadId });
      } else if (command?.name === 'review') {
        const review = await rpc.request<{ turn: { id: string } }>(
          'review/start',
          {
            threadId,
            delivery: 'inline',
            target: command.arguments
              ? { type: 'custom', instructions: command.arguments }
              : { type: 'uncommittedChanges' },
          } satisfies ReviewStartParams,
        );
        turnId = review.turn.id;
      } else {
        if (!command) input.onProviderTiming?.('inference_dispatch');
        const turn = await rpc.request<{ turn: { id: string } }>(
          'turn/start',
          start,
        );
        turnId = turn.turn.id;
      }
      owner.ready();
      if (turnId) input.onRecovery?.({ turnId });
      let finalText = '';
      let streamedText = '';
      for await (const event of rpc.events) {
        owner.check();
        const p = event.params ?? {};
        if (p.threadId !== threadId) continue;
        if (command && event.method === 'turn/started' && !turnId) {
          turnId = (p.turn as { id: string }).id;
          continue;
        }
        if (p.turnId && p.turnId !== turnId) continue;
        const item = p.item as { type?: string } | undefined;
        if (event.method?.startsWith('item/') && item?.type !== 'userMessage') {
          started = true;
          clearTimeout(release);
          release = undefined;
        }
        if (event.method === 'error' && p.willRetry === true) {
          const failure = p.error as Pick<TurnError, 'message' | 'codexErrorInfo'>;
          const kind = codexErrorKind(failure.codexErrorInfo);
          // "Reconnecting... 2/5", then "Reconnecting... waiting for network" for as long as it takes.
          const counted = /(\d+)\/(\d+)/.exec(failure.message);
          const attempt = Number(counted?.[1] ?? counted?.[2] ?? 5);
          yield { type: 'retry', attempt, maxRetries: Math.max(attempt, Number(counted?.[2] ?? 5)), retryInMs: 0,
            ...(kind ? { kind } : {}), provider: 'codex' };
          const after = input.releaseWhenOffline?.afterMs;
          if (kind === 'connection' && after !== undefined && !started && !command && !release) {
            const active = rpc;
            release = setTimeout(() => {
              releasing = true;
              // Interrupt and keep reading, so anything that did run is still reported.
              void active.request('turn/interrupt', { threadId, turnId }).catch(() => {});
              release = setTimeout(() => void active.close(), 10_000);
            }, after);
          }
          continue;
        }
        if (
          event.method === 'item/agentMessage/delta' &&
          typeof p.delta === 'string'
        ) {
          streamedText += p.delta;
          yield { type: 'delta', text: p.delta };
        } else if (
          event.method === 'item/started' ||
          event.method === 'item/completed'
        ) {
          const item = p.item as {
            id?: string;
            status?: string;
            type: string;
            text?: string;
            phase?: string;
            tool?: string;
            server?: string;
            review?: string;
            result?: { content?: unknown; structuredContent?: unknown };
          };
          if (
            item.type === 'exitedReviewMode' &&
            event.method === 'item/completed'
          )
            finalText = item.review ?? finalText;
          if (
            item.type === 'agentMessage' &&
            event.method === 'item/completed' &&
            item.phase !== 'commentary'
          )
            finalText = item.text ?? finalText;
          if (event.method === 'item/completed' && item.type === 'mcpToolCall' &&
              item.server === 'lucidity' && item.tool === 'attach_file' && item.status === 'completed') {
            const attachment = attachmentFromToolResult(item.result?.structuredContent) ?? attachmentFromToolResult(item.result?.content);
            if (attachment) yield { type: 'attachment', attachment };
          }
          if (event.method === 'item/completed' && item.type === 'mcpToolCall' &&
              item.server === 'lucidity' && item.tool === 'present_decisions' && item.status === 'completed') {
            const set = decisionSetFromToolResult(item.result?.structuredContent) ?? decisionSetFromToolResult(item.result?.content);
            if (set) yield { type: 'decisions', set };
          }
          const name =
            item.type === 'commandExecution'
              ? 'Shell'
              : item.type === 'fileChange'
                ? 'Edit files'
                : item.type === 'mcpToolCall'
                  ? `mcp__${item.server}__${item.tool}`
                  : item.type === 'webSearch'
                    ? 'WebSearch'
                    : item.type === 'imageView'
                      ? 'View image'
                      : item.type === 'imageGeneration'
                        ? 'Generate image'
                        : item.type === 'dynamicToolCall'
                          ? (item.tool ?? 'Dynamic tool')
                          : undefined;
          if (item.type === 'contextCompaction')
            yield { type: 'compaction', phase: event.method === 'item/started' ? 'start' : 'end' };
          if (name)
            yield {
              type: 'tool_call',
              name,
              ...(item.id ? { itemId: item.id } : {}),
              ...(item.status ? { outcome: item.status } : {}),
              phase: event.method === 'item/started' ? 'start' : 'end',
            };
        } else if (event.method === 'turn/completed') {
          const completed = p.turn as {
            id: string;
            status: string;
            error?: Pick<TurnError, 'message' | 'codexErrorInfo' | 'additionalDetails'>;
          };
          if (completed.id !== turnId) continue;
          ended = true;
          if (releasing && completed.status !== 'completed')
            throw new ProviderError('Couldn’t reach Codex.', { kind: 'connection', provider: 'codex', unstarted: !started });
          if (completed.status === 'interrupted') throw abortError();
          if (completed.status !== 'completed')
            throw codexTurnError(completed.error, `Codex turn ${completed.status}.`, !started && !command);
          reusable = true;
          if (command)
            yield {
              type: 'tool_call',
              name:
                command.name === 'compact'
                  ? 'Compact conversation'
                  : `/${command.name}`,
              phase: 'end',
            };
          yield {
            type: 'done',
            text:
              command?.name === 'compact'
                ? 'Conversation compacted. You can continue here.'
                : (finalText || streamedText).trim(),
            sessionId: threadId,
          };
          return;
        }
      }
      throw new Error('Codex disconnected before completing the turn.');
    } catch (error) {
      owner.check();
      throw error;
    } finally {
      ended = true;
      clearTimeout(release);
      owner.controller.signal.removeEventListener('abort', abort);
      try {
        if (rpc && reusable && thread && !input.isolateContext && !owner.controller.signal.aborted)
          await this.sessions.keep({ rpc, thread, fingerprint });
        else await rpc?.close();
      } finally {
        owner.close();
      }
    }
  }
}
