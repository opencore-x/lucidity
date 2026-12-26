import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { AsyncQueue } from './asyncQueue.js';
import { stripUnsafeEnv } from './claudeCode.js';
import { ProviderError } from './providerError.js';

const require = createRequire(import.meta.url);
const { version: lucidityVersion } = require('../../package.json') as {
  version: string;
};

export const CODEX_RUNTIME_VERSION = '0.177.4';
export interface RpcMessage {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: unknown;
  error?: { message: string; code?: number };
}
/** Retain transport evidence without requiring callers to log provider text. */
export class CodexRpcError extends Error {
  constructor(message: string, readonly method: string,
    readonly failure: 'rejected' | 'timeout' | 'disconnected', readonly code?: number) {
    super(message);
  }
}
export interface CodexConnection {
  readonly pid?: number;
  readonly isConnected?: boolean;
  events: AsyncIterable<RpcMessage>;
  request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T>;
  respond(id: number | string, result: unknown): void;
  onRequest?: (message: RpcMessage) => Promise<unknown>;
  /** Completed turns may retain the transport while discarding idle notifications. */
  setIdle?(idle: boolean): void;
  close(): void | Promise<void>;
}

export function codexSubscriptionEnv(): NodeJS.ProcessEnv {
  const env = stripUnsafeEnv(process.env);
  for (const key of ['OPENAI_API_KEY', 'CODEX_API_KEY', 'OPENAI_BASE_URL'])
    delete env[key];
  return env;
}

export function bundledCodexEntrypoint(): string {
  return require.resolve('@openai/codex/bin/codex.js');
}

/** Bidirectional stdio JSON-RPC. Pending requests fail on timeout or child exit. */
export class CodexRpc implements CodexConnection {
  get pid(): number | undefined { return this.child.pid; }
  readonly events = new AsyncQueue<RpcMessage>();
  onRequest?: (message: RpcMessage) => Promise<unknown>;
  private child: ChildProcessWithoutNullStreams;
  private readonly exited: Promise<void>;
  private sequence = 0;
  private closed = false;
  private idle = false;
  get isConnected(): boolean {
    return !this.closed;
  }
  private pending = new Map<
    number,
    {
      method: string;
      resolve: (value: unknown) => void;
      reject: (error: Error) => void;
    }
  >();

  constructor(command?: string, cwd?: string, env?: Record<string, string>) {
    const inherited = codexSubscriptionEnv();
    if (env?.CODEX_HOME) {
      for (const key of ['CODEX_ACCESS_TOKEN', 'OPENAI_ACCESS_TOKEN', 'CODEX_AUTH_JSON', 'CODEX_HOME', 'CODEX_SQLITE_HOME']) delete inherited[key];
    }
    const prefix = command
      ? []
      : [bundledCodexEntrypoint()];
    this.child = spawn(
      command ?? process.execPath,
      [
        ...prefix,
        'app-server',
        '--listen',
        'stdio://',
        '-c',
        'forced_login_method="chatgpt"',
        '-c',
        'model_provider="openai"',
      ],
      {
        cwd,
        env: { ...inherited, ...env },
        stdio: ['pipe', 'pipe', 'pipe'],
      },
    );
    this.exited = new Promise((resolve) => {
      this.child.once('close', () => resolve());
      this.child.once('error', () => resolve());
    });
    // Drain stderr without retaining potentially sensitive prompt/config diagnostics.
    this.child.stderr.on('data', () => {});
    this.child.stdin.on('error', () => {});
    this.child.on('error', (error) =>
      this.finish(new Error(`Cannot start Codex: ${error.message}`)),
    );
    this.child.on('close', (code) =>
      this.finish(new Error(`Codex disconnected (exit ${code ?? 'signal'}).`)),
    );
    const lines = createInterface({ input: this.child.stdout });
    lines.on('line', (line) => {
      let message: RpcMessage;
      try {
        message = JSON.parse(line);
      } catch {
        this.finish(new Error('Invalid JSON from Codex.'));
        return;
      }
      if (!message || typeof message !== 'object') {
        this.finish(new Error('Invalid response from Codex.'));
        return;
      }
      if (message.method && message.id !== undefined) {
        // Permission callbacks must not block response/notification processing.
        void Promise.resolve()
          .then(() => this.onRequest?.(message))
          .then(
            (result) =>
              this.respond(message.id!, result ?? { decision: 'decline' }),
            () => this.respond(message.id!, { decision: 'decline' }),
          );
      } else if (message.id !== undefined) {
        const pending = this.pending.get(Number(message.id));
        if (!pending) return;
        if (message.error) pending.reject(new CodexRpcError(message.error.message, pending.method, 'rejected',
          Number.isSafeInteger(message.error.code) ? message.error.code : undefined));
        else pending.resolve(message.result);
      } else if (message.method && !this.closed && !this.idle)
        this.events.push(message);
    });
  }

  private write(value: unknown): void {
    if (this.closed) throw new Error('Codex is disconnected.');
    this.child.stdin.write(JSON.stringify(value) + '\n');
  }
  setIdle(idle: boolean): void {
    this.idle = idle;
    if (idle) this.events.discardPending();
  }
  notify(method: string, params?: unknown): void {
    this.write({ method, params });
  }
  respond(id: number | string, result: unknown): void {
    if (!this.closed) this.write({ id, result });
  }
  request<T>(method: string, params: unknown, signal?: AbortSignal): Promise<T> {
    if (signal?.aborted) return Promise.reject(signal.reason);
    if (this.closed) return Promise.reject(new CodexRpcError('Codex is disconnected.', method, 'disconnected'));
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const cleanup = () => {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
        this.pending.delete(id);
      };
      const fail = (error: Error) => { cleanup(); reject(error); };
      const abort = () => fail(signal!.reason);
      const timer = setTimeout(() => fail(new CodexRpcError(`Codex ${method} timed out.`, method, 'timeout')), 60_000);
      this.pending.set(id, {
        method,
        resolve: (value) => { cleanup(); resolve(value as T); },
        reject: fail,
      });
      signal?.addEventListener('abort', abort, { once: true });
      try {
        this.write({ id, method, params });
      } catch (error) {
        fail(new CodexRpcError(error instanceof Error ? error.message : 'Codex write failed.', method, 'disconnected'));
      }
    });
  }
  private finish(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      entry.reject(new CodexRpcError(error.message, entry.method, 'disconnected'));
    }
    this.pending.clear();
    this.events.end(error);
    this.child.kill('SIGTERM');
    const kill = setTimeout(() => {
      if (this.child.exitCode === null) this.child.kill('SIGKILL');
    }, 1500);
    kill.unref();
    this.child.once('close', () => clearTimeout(kill));
  }
  async close(): Promise<void> {
    this.finish(new Error('Codex session closed.'));
    await this.exited;
  }
}

export async function initializeCodex(rpc: CodexConnection, requireLogin = true, experimentalApi = false, signal?: AbortSignal): Promise<void> {
  await rpc.request('initialize', {
    clientInfo: { name: 'lucidity', version: lucidityVersion },
    capabilities: { experimentalApi },
  }, signal);
  if (rpc instanceof CodexRpc) rpc.notify('initialized');
  if (requireLogin) await checkCodexAccount(rpc);
}

type AccountRead = {
  account: { type: string; email?: string; workspaceName?: string; planType?: string } | null;
  workspaceRouting?: { chatgptAccountId?: unknown };
};

export class CodexAccountLookupError extends Error {
  constructor(readonly transient = false, readonly routing = false) { super('Could not read the Codex account. Retry verification in AI providers.'); }
}

const SETUP_METHODS = ['initialize', 'account/read', 'model/list', 'config/read', 'thread/start', 'thread/resume'];
const ROUTING_FAILURE = /^workspace routing discovery (failed|timed out)\.?$/i;

/**
 * A failure that happened before the model could act. `certain` is a connection
 * error. `possible` is what Codex says when it cannot look up the workspace, which
 * a dead connection and a broken account share, so the caller checks reachability.
 */
export function unstartedConnectionFailure(error: unknown): 'certain' | 'possible' | undefined {
  if (error instanceof ProviderError) return error.kind === 'connection' && error.unstarted ? 'certain' : undefined;
  if (error instanceof CodexAccountLookupError) return error.routing ? 'possible' : undefined;
  return error instanceof CodexRpcError && error.failure === 'rejected' && SETUP_METHODS.includes(error.method) &&
    ROUTING_FAILURE.test(error.message.trim()) ? 'possible' : undefined;
}

type AccountCheck = { signal?: AbortSignal; retry?: () => boolean; assertRoute?: () => void };

/** Read-only verification on the selected connection. The caller owns the retry budget. */
export async function readCodexAccount(rpc: CodexConnection, { signal, retry, assertRoute }: AccountCheck = {}) {
  const budget = AbortSignal.any([...(signal ? [signal] : []), AbortSignal.timeout(15_000)]);
  for (let attempt = 0; ; attempt++) {
    signal?.throwIfAborted();
    assertRoute?.();
    let auth: AccountRead;
    try {
      auth = await rpc.request<AccountRead>('account/read', { refreshToken: false }, budget);
    } catch (error) {
      signal?.throwIfAborted();
      assertRoute?.();
      if (error instanceof Error && error.name === 'AccountPolicyError') throw error;
      const readFailure = error instanceof CodexRpcError && error.method === 'account/read' ? error : undefined;
      const routingTimeout = readFailure?.failure === 'rejected' &&
        /^workspace routing discovery timed out\.?$/i.test(readFailure.message.trim());
      if (attempt === 0 && routingTimeout && !budget.aborted && rpc.isConnected !== false && retry?.()) continue;
      // Transport failures may recover on a later account check, but cannot
      // authorize another in-turn request on this connection.
      throw new CodexAccountLookupError(routingTimeout || budget.aborted ||
        readFailure?.failure === 'disconnected' || readFailure?.failure === 'timeout',
        readFailure?.failure === 'rejected' && ROUTING_FAILURE.test(readFailure.message.trim()));
    }
    signal?.throwIfAborted();
    assertRoute?.();
    if (budget.aborted || !auth || (auth.account !== null && auth.account?.type !== 'chatgpt' && auth.account?.type !== 'apiKey'))
      throw new CodexAccountLookupError();
    return auth;
  }
}

export function codexWorkspaceId(auth: AccountRead) {
  const workspace = auth?.workspaceRouting?.chatgptAccountId;
  return typeof workspace === 'string' && !!workspace.trim() && workspace === workspace.trim() ? workspace : undefined;
}

export async function checkCodexAccount(rpc: CodexConnection, assertIdentity?: (workspaceId: string | undefined) => void,
  options?: AccountCheck & { workspaceRequired?: () => boolean }) {
  const auth = assertIdentity ? await readCodexAccount(rpc, options)
    : await rpc.request<AccountRead>('account/read', { refreshToken: false });
  const signedIn = auth?.account?.type === 'chatgpt';
  if (!signedIn) {
    const error = new Error('Codex needs ChatGPT subscription login. Sign in to this profile in AI providers.');
    if (options?.workspaceRequired?.() ?? !!assertIdentity) error.name = 'AccountPolicyError';
    throw error;
  }
  assertIdentity?.(codexWorkspaceId(auth));
}
