import { parseAgentCommand, type AgentCommandOption } from '@lucidity/shared';
import { readFileSync } from 'node:fs';
import {
  CodexRpc,
  initializeCodex,
  type CodexConnection,
  type RpcMessage,
} from './codexRpc.js';
import { LiveTurns, abortError } from './liveTurns.js';
import type {
  AgentExecutor,
  ExecutorRunInput,
  ExecutorStreamEvent,
  ExecutorModel,
  ExecutorResult,
} from './types.js';
import type { ThreadStartParams } from './codexProtocol/v2/ThreadStartParams.js';
import type { ThreadResumeParams } from './codexProtocol/v2/ThreadResumeParams.js';
import type { TurnStartParams } from './codexProtocol/v2/TurnStartParams.js';
import type { TurnSteerParams } from './codexProtocol/v2/TurnSteerParams.js';
import type { ModelListResponse } from './codexProtocol/v2/ModelListResponse.js';
import type { UserInput } from './codexProtocol/v2/UserInput.js';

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

/** Override inherited tool integrations before starting any thread. */
export function codexRunConfig(
  input: ExecutorRunInput,
  inherited: Record<string, unknown>,
): NonNullable<ThreadStartParams['config']> {
  const config: NonNullable<ThreadStartParams['config']> = {
    'features.shell_tool': !!input.permissionMode && !input.noTools,
    'features.apps': false,
    'features.multi_agent': false,
    'features.multi_agent_v2': false,
    // Keep inherited integrations outside Lucidity's permission surface disabled.
    'features.plugins': false,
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
    'features.hooks': !!input.permissionMode && input.permissionMode !== 'plan' && !input.noTools,
    model_provider: 'openai',
  };
  // config/read expands optional fields to null; those cannot round-trip to TOML.
  // Disable inherited entries with their transport only, without copying defaults.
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
    serversConfig[name] =
      typeof raw.url === 'string'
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
  config.plugins = Object.fromEntries(
    Object.keys((inherited.plugins ?? {}) as object).map((name) => [
      name,
      { enabled: false },
    ]),
  );
  if (input.noTools) config.web_search = 'disabled';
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

export class CodexExecutor implements AgentExecutor {
  readonly name = 'codex-app-server';
  readonly strictResume = true;
  private readonly turns = new LiveTurns();
  constructor(
    private readonly options: {
      command?: string;
      connect?: (cwd?: string) => CodexConnection;
    } = {},
  ) {}
  private connect(cwd?: string) {
    return (
      this.options.connect?.(cwd) ?? new CodexRpc(this.options.command, cwd)
    );
  }
  steer(requestId: string, text: string) {
    return this.turns.steer(requestId, text);
  }
  async interrupt(requestId: string) {
    return this.turns.interrupt(requestId);
  }
  async dispose() {
    this.turns.dispose();
  }

  async models(): Promise<ExecutorModel[]> {
    const rpc = this.connect();
    try {
      await initializeCodex(rpc);
      const models: ExecutorModel[] = [];
      let cursor: string | null = null;
      do {
        const page: ModelListResponse = await rpc.request('model/list', {
          cursor,
          limit: 100,
        });
        models.push(
          ...page.data.map((model) => ({
            id: model.model,
            label: model.displayName,
            description: model.description,
            isDefault: model.isDefault,
            defaultEffort: model.defaultReasoningEffort,
            ...(model.upgrade ? { upgrade: model.upgrade } : {}),
            efforts: model.supportedReasoningEfforts.map(
              (effort) => effort.reasoningEffort,
            ),
          })),
        );
        cursor = page.nextCursor;
      } while (cursor);
      return models;
    } finally {
      rpc.close();
    }
  }

  async commands(): Promise<AgentCommandOption[]> {
    return [
      {
        name: 'compact',
        description: 'Summarize older messages to free up context.',
        argumentHint: '',
      },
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
    const command = parseAgentCommand(input.userPrompt);
    if (command) {
      if (command.name !== 'compact')
        throw new Error(
          `/${command.name} is not supported by Codex in Lucidity.`,
        );
      if (!input.resume)
        throw new Error('Start a conversation before using /compact.');
      if (command.arguments || input.images?.length)
        throw new Error(
          '/compact does not accept arguments or images with Codex.',
        );
    }
    let threadId = '';
    let turnId = '';
    let ended = false;
    const rpc = this.connect(input.cwd);
    let owner: ReturnType<LiveTurns['open']>;
    try {
      owner = this.turns.open(input, async (text) => {
        if (command)
          throw new Error(
            'Wait for the command to finish before sending a message.',
          );
        if (!turnId || ended)
          throw new Error('Codex has no active turn to steer.');
        const params: TurnSteerParams = {
          threadId,
          expectedTurnId: turnId,
          input: userInput({ userPrompt: text }),
        };
        await rpc.request('turn/steer', params);
      });
    } catch (error) {
      rpc.close();
      throw error;
    }
    const abort = () => {
      if (turnId && !ended) {
        void rpc
          .request('turn/interrupt', { threadId, turnId })
          .catch(() => {})
          .finally(() => rpc.close());
        const timer = setTimeout(() => rpc.close(), 1000);
        timer.unref();
      } else rpc.close();
    };
    owner.controller.signal.addEventListener('abort', abort, { once: true });
    rpc.onRequest = async (request: RpcMessage) => {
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
      await initializeCodex(rpc);
      const inherited = await rpc.request<{ config: Record<string, unknown> }>(
        'config/read',
        { includeLayers: false, cwd: input.cwd },
      );
      const params: ThreadStartParams = {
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
      const thread = input.resume
        ? await rpc.request<{ thread: { id: string } }>('thread/resume', {
            ...params,
            threadId: input.resume,
          } satisfies ThreadResumeParams)
        : await rpc.request<{ thread: { id: string } }>('thread/start', params);
      threadId = thread.thread.id;
      // Publish affinity before tools run, so an interrupted first turn can resume safely.
      yield { type: 'session', sessionId: threadId };
      const start: TurnStartParams = {
        threadId,
        input: userInput(input),
        model: input.model,
        effort: input.effort as TurnStartParams['effort'],
      };
      if (command) {
        yield {
          type: 'tool_call',
          name: 'Compact conversation',
          phase: 'start',
        };
        await rpc.request('thread/compact/start', { threadId });
      } else {
        const turn = await rpc.request<{ turn: { id: string } }>(
          'turn/start',
          start,
        );
        turnId = turn.turn.id;
      }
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
            type: string;
            text?: string;
            phase?: string;
            tool?: string;
            server?: string;
          };
          if (
            item.type === 'agentMessage' &&
            event.method === 'item/completed' &&
            item.phase !== 'commentary'
          )
            finalText = item.text ?? finalText;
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
          if (name)
            yield {
              type: 'tool_call',
              name,
              phase: event.method === 'item/started' ? 'start' : 'end',
            };
        } else if (event.method === 'turn/completed') {
          const completed = p.turn as {
            id: string;
            status: string;
            error?: { message?: string };
          };
          if (completed.id !== turnId) continue;
          ended = true;
          if (completed.status === 'interrupted') throw abortError();
          if (completed.status !== 'completed')
            throw new Error(
              completed.error?.message ?? `Codex turn ${completed.status}.`,
            );
          if (command)
            yield {
              type: 'tool_call',
              name: 'Compact conversation',
              phase: 'end',
            };
          yield {
            type: 'done',
            text: command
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
      owner.controller.signal.removeEventListener('abort', abort);
      rpc.close();
      owner.close();
    }
  }
}
