import {
  createServer,
  type IncomingMessage,
  type Server,
  type ServerResponse,
} from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import {
  createApiClient,
  buildChatSystemPrompt,
  buildChatToolsNote,
  type AgentExecutor,
  type ExecutorRunInput,
  RECALL_GUIDANCE,
  withCurrentContext,
} from '@lucidity/runtime';
import { AttachmentImportCommandSchema, FILE_UPLOAD_MAX_CHUNK_BYTES, WorktreeLifecycleRequestSchema, WorkspaceIOCommandSchema, WORKSPACE_IO_READ_ACTIONS, type WorkspaceIOCommand } from '@lucidity/shared';
import type { AttachmentStore } from '../attachments/store.js';
import { titleSuggestionRequestSchema } from '../coding/workspaceTitle.js';
import type { WorkspaceRegistry } from '../coding/workspaceRegistry.js';
import type { DaemonConfig, ChatAgentWiring } from '../config.js';
import { LaneQueue } from '../queue.js';
import type { WorkAdmission } from '../updates/admission.js';
import { createVault } from '../vault.js';
import { loadAskContext } from '../room/context.js';
import type { McpWiring } from '../mcp/config.js';
import type { AutomationService } from '../automations/service.js';
import { recallCommand, type RecallBackend } from '../recall/command.js';
import { checkpointWorker, type CheckpointRuntime } from '../coding/checkpointWorker.js';
import type { AgentMessages } from '../coding/agentMessages.js';
import { worktreeListAnswer, worktreeQuerySchema, worktreeReceiptAnswer } from '../coding/worktreeToolAnswer.js';

import type { RelayStatus } from '../room/client.js';

export interface ChatServerDeps {
  relayStatus?: () => RelayStatus;
  developmentMaintenance?: { command(input: unknown): unknown };
  agents?: Pick<AgentMessages, 'command'> & Partial<Pick<AgentMessages, 'sourceFor'>>;
  checkpoint?: CheckpointRuntime;
  memoryContext?: (query?: string) => Promise<string | undefined>;
  recallContext?: (query: string) => Promise<string | undefined>;
  recall?: RecallBackend;
  admission?: WorkAdmission;
  signal?: AbortSignal;
  automations?: AutomationService;
  workspaces?: WorkspaceRegistry;
  editor?: { computerId: string; read(command: WorkspaceIOCommand): Promise<unknown>; addRepositories?(input: unknown): unknown; scanRepositoryFolders?(input: unknown): unknown };
  /** Same-computer attachment transfer: uploads, bound reads and agent imports without the relay. */
  attachments?: { store: AttachmentStore; computerId: string; roots: string[]; retained: (requestId: string) => boolean;
    /** sha256(apiUrl + newline + apiKey): what a process holding the pairing key can prove. */
    account: string;
    /** Tokens minted over the relay for devices that cannot hold the key. */
    sessions?: { verify(token: unknown): boolean } };
  config: DaemonConfig;
  executor: AgentExecutor;
  token: string;
  /** Shared lane queue (so chat turns serialize against briefings too). */
  queue?: LaneQueue;
  /** Scoped MCP tool wiring (GitHub #98). Undefined = read-only chat. */
  mcp?: McpWiring;
  /** Puny God shell/edit wiring (task #330). Undefined = the caged, tool-less chat. */
  chatAgent?: ChatAgentWiring;
}

function readBody(req: IncomingMessage, limit = 128_000): Promise<string> {
  return new Promise((resolve, reject) => {
    let data = '';
    req.on('data', (c) => {
      data += c;
      if (data.length > limit) {
        reject(new Error('Request body too large'));
        req.destroy();
      }
    });
    req.on('end', () => resolve(data));
    req.on('error', reject);
  });
}

/**
 * The "lite local gateway": a loopback HTTP server hosting interactive Lucid.
 * `POST /chat` { message, sessionId? } streams the reply as SSE. Turn 1 (no
 * sessionId) loads persona + memory + a task snapshot into the chat system
 * prompt and assigns a session id; later turns resume it (claude keeps the
 * context + system prompt). Bearer-token auth; bind to 127.0.0.1 only.
 */
export function createChatServer(deps: ChatServerDeps): Server {
  const { config, executor, token, mcp, chatAgent } = deps;
  const queue = deps.queue ?? new LaneQueue();
  const vault = createVault(config.vaultPath);

  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) res.writeHead(500);
      res.end();
    });
  });

  async function handle(
    req: IncomingMessage,
    res: ServerResponse,
  ): Promise<void> {
    if (deps.signal?.aborted) {
      res.writeHead(503);
      res.end('Lucidity is restarting. Reconnect before sending.');
      return;
    }
    if (req.method === 'GET' && (req.url === '/health' || req.url === '/live')) {
      const relay = deps.relayStatus?.() ?? 'initializing';
      const ok = req.url === '/live' || relay === 'ready';
      res.writeHead(ok ? 200 : 503, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
      res.end(JSON.stringify({ ok, relay }));
      return;
    }
    if (
      req.method !== 'POST' ||
      !['/chat', '/automations', '/recall', '/worktrees', '/editor/read', '/editor/repositories', '/editor/repository-scan', '/agents', '/maintenance',
        '/attachments/upload', '/attachments/read', '/attachments/import', '/attachments/source'].includes(req.url ?? '')
    ) {
      res.writeHead(404);
      res.end('not found');
      return;
    }
    if (req.headers['authorization'] !== `Bearer ${token}`) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'unauthorized' }));
      return;
    }
    if (req.url?.startsWith('/attachments/')) {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      if (!deps.attachments) { res.writeHead(404); res.end(JSON.stringify({ error: 'Attachments are unavailable on this computer.' })); return; }
      if (req.headers.origin || req.headers['x-lucidity-computer'] !== deps.attachments.computerId) {
        res.writeHead(403); res.end(JSON.stringify({ error: 'This attachment route belongs to another computer.' })); return;
      }
      // The token file proves local access, not the signed-in account: a desktop signed into another
      // account on this machine can read it. Require the pairing key's digest or a relay-minted session.
      const account = req.headers['x-lucidity-account'];
      const session = () => deps.attachments?.sessions?.verify(req.headers['x-lucidity-attachment-session']);
      const source = req.url === '/attachments/source';
      if (!(typeof account === 'string' && account === deps.attachments.account && !source) && !session()) {
        res.writeHead(403); res.end(JSON.stringify({ error: 'Prove the signed-in account first: request an attachment session over the relay, or send the account header.' })); return;
      }
      try {
        const { store, roots, retained } = deps.attachments;
        const body = JSON.parse(await readBody(req, source ? 1024 : Math.ceil(FILE_UPLOAD_MAX_CHUNK_BYTES / 3) * 4 + 16_384));
        const result = req.url === '/attachments/upload' ? await store.command(body)
          : req.url === '/attachments/read' ? await store.read(body, retained)
          : source ? { source: await store.source(body, roots, retained) }
          : { attachment: await store.import(AttachmentImportCommandSchema.parse(body), roots) };
        if (source && !session()) { res.writeHead(403); res.end('{}'); return; }
        res.writeHead(200); res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400); res.end(JSON.stringify({ error: !source && error instanceof Error ? error.message : 'Invalid attachment request.' }));
      }
      return;
    }
    if (req.url === '/maintenance') {
      if (req.headers.origin) { res.writeHead(403); res.end(); return; }
      if (!deps.developmentMaintenance) { res.writeHead(404); res.end(); return; }
      res.setHeader('Content-Type', 'application/json'); res.setHeader('Cache-Control', 'no-store');
      try { res.end(JSON.stringify(deps.developmentMaintenance.command(JSON.parse(await readBody(req))))); }
      catch { res.writeHead(409); res.end(JSON.stringify({ error: 'Refresh admission is unavailable or owned by another operation' })); }
      return;
    }
    if (req.url === '/agents') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      const account = () => createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
      const owner = account();
      if (req.headers.origin || req.headers['x-lucidity-account'] !== owner) {
        res.writeHead(403); res.end(JSON.stringify({ error: 'Agent messaging belongs to another account or client.' })); return;
      }
      if (!deps.agents) { res.writeHead(503); res.end(JSON.stringify({ error: 'Agent messaging is unavailable on this computer.' })); return; }
      try {
        const input = JSON.parse(await readBody(req));
        const controller = new AbortController();
        res.once('close', () => controller.abort());
        const checkAccount = () => {
          if (owner !== account()) throw new Error('The account changed. Reconnect before sending.');
        };
        const execute = async () => {
          checkAccount();
          if (input.action === 'rename-worker' || input.action === 'stop-agent-turn')
            return deps.agents!.command(input, deps.signal ? AbortSignal.any([controller.signal, deps.signal]) : controller.signal);
          if (input.action === 'checkpoint') {
            if (!deps.checkpoint || !deps.workspaces || !deps.agents?.sourceFor)
              throw Error('Worker checkpointing is unavailable on this computer.');
            return checkpointWorker(input, {
              ...deps.checkpoint, workspaces: deps.workspaces, agents: { sourceFor: deps.agents.sourceFor.bind(deps.agents) },
              checkAccount, api: createApiClient(config),
              signal: AbortSignal.any([controller.signal, AbortSignal.timeout(14_000), ...(deps.signal ? [deps.signal] : [])]),
            });
          }
          return deps.agents!.command(input, controller.signal);
        };
        const mutation = input.action === 'send' || input.action === 'checkpoint' || input.action === 'rename-worker';
        const result = deps.admission && input.action === 'stop-agent-turn' ? await deps.admission.control(execute)
          : deps.admission && mutation ? await deps.admission.run(execute) : await execute();
        if (owner !== account()) throw new Error('The account changed. Reconnect before reading the reply.');
        res.writeHead(200); res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400); res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid agent message.' }));
      }
      return;
    }
    if (req.url === '/editor/read' || req.url === '/editor/repositories' || req.url === '/editor/repository-scan') {
      res.setHeader('Content-Type', 'application/json');
      res.setHeader('Cache-Control', 'no-store');
      if (!deps.editor) { res.writeHead(404); res.end('{}'); return; }
      if (req.headers.origin || req.headers['x-lucidity-computer'] !== deps.editor.computerId) {
        res.writeHead(403); res.end('{}'); return;
      }
      try {
        if (req.url !== '/editor/read') {
          const add = req.url === '/editor/repositories' ? deps.editor.addRepositories : deps.editor.scanRepositoryFolders;
          if (!add) { res.writeHead(404); res.end('{}'); return; }
          const input = JSON.parse(await readBody(req));
          const execute = async () => add(input);
          const result = deps.admission ? await deps.admission.run(execute) : await execute();
          res.writeHead(200); res.end(JSON.stringify({ computerId: deps.editor.computerId, result })); return;
        }
        const command = WorkspaceIOCommandSchema.parse(JSON.parse(await readBody(req)));
        if (!WORKSPACE_IO_READ_ACTIONS.has(command.operation.action)) {
          res.writeHead(403); res.end('{}'); return;
        }
        const execute = () => deps.editor!.read(command);
        const result = deps.admission ? await deps.admission.run(execute) : await execute();
        res.writeHead(200); res.end(JSON.stringify({ computerId: deps.editor.computerId, result }));
      } catch (error) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Could not read this file.' }));
      }
      return;
    }
    if (req.url === '/recall') {
      res.setHeader('Content-Type', 'application/json');
      const account = createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex');
      if (req.headers['x-lucidity-account'] !== account) {
        res.writeHead(403); res.end(JSON.stringify({ error: 'The recall connection belongs to another account.' })); return;
      }
      if (!deps.recall) { res.writeHead(503); res.end(JSON.stringify({ error: 'Recall is unavailable on this computer.' })); return; }
      try {
        const turn = req.headers['x-lucidity-memory-turn'];
        const result = await recallCommand(deps.recall, JSON.parse(await readBody(req)), typeof turn === 'string' ? turn : undefined);
        if (account !== createHash('sha256').update(`${config.apiUrl}\n${config.apiKey}`).digest('hex'))
          throw new Error('The account changed during recall.');
        res.writeHead(200); res.end(JSON.stringify(result));
      } catch (error) {
        res.writeHead(400); res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid recall request.' }));
      }
      return;
    }
    if (req.url === '/worktrees') {
      res.setHeader('Content-Type', 'application/json');
      try {
        if (!deps.workspaces) throw new Error('Worktree management is unavailable on this daemon.');
        const body = JSON.parse(await readBody(req));
        if (body.action === 'plan-context' || body.action === 'update-plan') {
          const result = deps.workspaces.planMetadata(body);
          res.writeHead(200); res.end(JSON.stringify(result)); return;
        }
        if (body.action === 'summary-context' || body.action === 'update-summary') {
          const result = deps.workspaces.summaryMetadata(body);
          res.writeHead(200); res.end(JSON.stringify(result)); return;
        }
        if (body.action === 'suggest-title') {
          const request = titleSuggestionRequestSchema.parse(body);
          const result = deps.workspaces.suggestTitle(request.requestId, request.title);
          res.writeHead(200); res.end(JSON.stringify(result)); return;
        }
        const request = WorktreeLifecycleRequestSchema.parse(body);
        const workspaces = deps.workspaces;
        const execute = async () => {
          if (request.action === 'list')
            return worktreeListAnswer(workspaces.toolRecords(), worktreeQuerySchema.parse(body));
          const made = request.action === 'create'
            ? { creation: workspaces.requestCreation(request, work => deps.admission ? deps.admission.run(work) : work()) }
            : { operation: workspaces.requestLifecycle(request) };
          return worktreeReceiptAnswer(workspaces.toolRecords(), made);
        };
        const answer = deps.admission ? await deps.admission.run(execute) : await execute();
        res.writeHead(200);
        res.end(JSON.stringify(answer));
      } catch (error) {
        res.writeHead(400);
        res.end(JSON.stringify({ error: error instanceof Error ? error.message : 'Invalid worktree request' }));
      }
      return;
    }
    if (req.url === '/automations') {
      res.setHeader('Content-Type', 'application/json');
      if (!deps.automations) {
        res.writeHead(503);
        res.end(
          JSON.stringify({
            error: 'Automations are unavailable on this daemon',
          }),
        );
        return;
      }
      try {
        const body = JSON.parse(await readBody(req));
        // The same shared wire contract validates HTTP and room callers.
        const { HarnessRequestSchema } = await import('@lucidity/shared');
        const { uuidv7 } = await import('uuidv7');
        const request = HarnessRequestSchema.parse({ ...body, id: uuidv7() });
        if (request.kind !== 'getAutomations' && request.kind !== 'automation')
          throw new Error('Expected an automation request');
        const snapshot =
          request.kind === 'getAutomations'
            ? deps.automations.snapshot(request)
            : await deps.automations.command(request.command);
        res.writeHead(200);
        res.end(JSON.stringify(snapshot));
      } catch (error) {
        res.writeHead(400);
        res.end(
          JSON.stringify({
            error:
              error instanceof Error
                ? error.message
                : 'Invalid automation request',
          }),
        );
      }
      return;
    }

    let parsed: { message?: string; sessionId?: string };
    try {
      parsed = JSON.parse(await readBody(req));
    } catch {
      res.writeHead(400);
      res.end('invalid json');
      return;
    }
    const message = (parsed.message ?? '').trim();
    if (!message) {
      res.writeHead(400);
      res.end('empty message');
      return;
    }
    if (!executor.runStream) {
      res.writeHead(501);
      res.end('streaming not supported');
      return;
    }

    if (deps.admission?.accepting === false) {
      res.writeHead(503, { 'Retry-After': '5' });
      res.end('Computer update in progress. Retry after reconnecting.');
      return;
    }
    const resume = parsed.sessionId;
    const sessionId = resume ?? randomUUID();

    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache',
      Connection: 'keep-alive',
    });
    const send = (obj: unknown) =>
      res.write(`data: ${JSON.stringify(obj)}\n\n`);
    send({ type: 'session', sessionId });

    const ac = new AbortController();
    req.on('close', () => ac.abort());

    await queue.run(sessionId, async () => {
      try {
        const execute = async () => {
          const input = await buildChatInput();
          for await (const ev of executor.runStream!({
            ...input,
            signal: deps.signal ? AbortSignal.any([ac.signal, deps.signal]) : ac.signal,
          })) {
            if (ev.type === 'session')
              send({ type: 'session', sessionId: ev.sessionId });
            else if (ev.type === 'delta') send({ type: 'delta', text: ev.text });
            else if (ev.type === 'attachment' || ev.type === 'decisions' || ev.type === 'compaction') send(ev);
            else if (ev.type === 'retry') continue; // Local chat clients have nowhere to show it, and it is not the end.
            else if (ev.type === 'tool_call')
              send({ type: 'tool_call', name: ev.name, phase: ev.phase });
            else
              send({
                type: 'done',
                sessionId: ev.sessionId ?? sessionId,
                costUsd: ev.costUsd,
              });
          }
        };
        if (deps.admission) await deps.admission.run(execute);
        else await execute();
      } catch (err) {
        send({
          type: 'error',
          message: err instanceof Error ? err.message : String(err),
        });
      } finally {
        res.end();
      }
    });

    async function buildChatInput(): Promise<ExecutorRunInput> {
      // Both transports use the same fresh context. It is supplied with the user turn,
      // while the persona/tool policy remains stable for a retained provider session.
      const context = await loadAskContext(config, vault, message, deps.recallContext, deps.memoryContext);
      const name = context.user.name ?? '';
      const tools = buildChatToolsNote(
        name,
        !!mcp,
        {
          tasks: config.capabilities?.tasks ?? false,
          memory: config.capabilities?.memory ?? false,
          automations: config.capabilities?.automations,
        },
        chatAgent ? { cwd: chatAgent.cwd } : undefined,
      );
      const systemPrompt = buildChatSystemPrompt({
        user: { name },
        persona: vault.readPersona(),
        tools,
      });
      return {
        userPrompt: withCurrentContext(message, context),
        systemPrompt: `${systemPrompt}\n\n${RECALL_GUIDANCE}`,
        ...(resume ? { resume } : { sessionId }),
        model: config.chatModel,
        effort: config.chatEffort,
        mcp,
        permissionMode: chatAgent?.permissionMode,
        cwd: chatAgent?.cwd,
      };
    }
  }
}
