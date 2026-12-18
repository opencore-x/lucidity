import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createRequire } from 'node:module';
import { AsyncQueue } from './asyncQueue.js';
import { stripUnsafeEnv } from './claudeCode.js';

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
  request<T>(method: string, params: unknown): Promise<T>;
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
      timer: ReturnType<typeof setTimeout>;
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
        this.pending.delete(Number(message.id));
        clearTimeout(pending.timer);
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
  request<T>(method: string, params: unknown): Promise<T> {
    if (this.closed) return Promise.reject(new CodexRpcError('Codex is disconnected.', method, 'disconnected'));
    const id = ++this.sequence;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new CodexRpcError(`Codex ${method} timed out.`, method, 'timeout'));
      }, 60_000);
      this.pending.set(id, {
        method,
        resolve: (value) => resolve(value as T),
        reject,
        timer,
      });
      try {
        this.write({ id, method, params });
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(new CodexRpcError(error instanceof Error ? error.message : 'Codex write failed.', method, 'disconnected'));
      }
    });
  }
  private finish(error: Error): void {
    if (this.closed) return;
    this.closed = true;
    for (const entry of this.pending.values()) {
      clearTimeout(entry.timer);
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

export async function initializeCodex(rpc: CodexConnection, requireLogin = true, experimentalApi = false): Promise<void> {
  await rpc.request('initialize', {
    clientInfo: { name: 'lucidity', version: lucidityVersion },
    capabilities: { experimentalApi },
  });
  if (rpc instanceof CodexRpc) rpc.notify('initialized');
  if (requireLogin) await checkCodexAccount(rpc);
}

export async function checkCodexAccount(rpc: CodexConnection, assertIdentity?: (workspaceId: string | undefined) => void) {
  let auth;
  try {
    auth = await rpc.request<{
      account: { type: string } | null;
      workspaceRouting?: { chatgptAccountId?: unknown };
    }>('account/read', { refreshToken: false });
  } catch (error) {
    // A failed read cannot turn a locked identity check into a retryable provider outage.
    assertIdentity?.(undefined);
    throw error;
  }
  const workspace = auth?.workspaceRouting?.chatgptAccountId;
  const signedIn = auth?.account?.type === 'chatgpt';
  assertIdentity?.(signedIn && typeof workspace === 'string' && workspace.trim() ? workspace : undefined);
  if (!signedIn)
    throw new Error(
      'Codex needs ChatGPT subscription login. Run codex login on this computer.',
    );
}
