import { spawn } from 'node:child_process';
import type {
  Options,
  Query,
  SDKMessage,
  SDKUserMessage,
  query,
} from '@anthropic-ai/claude-agent-sdk';
import { AsyncQueue } from './asyncQueue.js';
import type { ExecutorRunInput } from './types.js';

/** One SDK process, with approval and cancellation ownership rebound for each turn. */
export class ClaudeSession {
  readonly incoming = new AsyncQueue<SDKUserMessage>();
  readonly query: Query;
  readonly controller = new AbortController();
  pid?: number;
  sessionId?: string;
  totalCostUsd = 0;
  /** Live background tasks. The SDK reports changes only, so a turn that takes over starts here. */
  background = 0;
  ambient = false;
  private connected = true;
  private closing?: Promise<void>;
  private iterator?: AsyncIterator<SDKMessage, void>;
  private ahead?: Promise<IteratorResult<SDKMessage, void>>;
  private commands = new Set<string>();
  private binding?: {
    input: ExecutorRunInput;
    signal: AbortSignal;
    abort: () => void;
    approve: Options['canUseTool'];
  };
  get isConnected(): boolean {
    return this.connected && !this.controller.signal.aborted;
  }

  constructor(
    factory: typeof query,
    options: Options,
    readonly fingerprint: string,
    input: ExecutorRunInput,
    signal: AbortSignal,
  ) {
    this.bind(input, signal, options.canUseTool);
    this.query = factory({
      prompt: this.incoming,
      options: {
        ...options,
        abortController: this.controller,
        canUseTool: async (...args) => {
          const owner = this.binding;
          if (!owner || owner.signal.aborted || args[2].signal.aborted)
            return { behavior: 'deny', message: 'Turn ended.' };
          const answer = await owner.approve?.(...args);
          return this.binding === owner &&
            !owner.signal.aborted &&
            !args[2].signal.aborted &&
            answer
            ? answer
            : { behavior: 'deny', message: 'Turn ended.' };
        },
        spawnClaudeCodeProcess: (options) => {
          const child = spawn(options.command, options.args, {
            cwd: options.cwd,
            env: options.env,
            signal: options.signal,
            stdio: ['pipe', 'pipe', 'pipe'],
          });
          child.stderr.on('data', () => {});
          child.once('close', () => {
            this.connected = false;
          });
          child.once('error', () => {
            this.connected = false;
          });
          this.pid = child.pid;
          try {
            this.binding?.input.onRecovery?.({ pid: child.pid });
          } catch (error) {
            child.kill('SIGKILL');
            throw error;
          }
          return child;
        },
      },
    });
  }

  bind(
    input: ExecutorRunInput,
    signal: AbortSignal,
    approve: Options['canUseTool'],
  ): void {
    if (this.binding)
      throw new Error('Claude conversation already has an active turn.');
    if (!this.isConnected) throw new Error('Claude conversation disconnected.');
    this.commands.clear();
    const abort = () => this.controller.abort();
    this.binding = { input, signal, abort, approve };
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  }

  detach(): void {
    const owner = this.binding;
    owner?.signal.removeEventListener('abort', owner.abort);
    this.binding = undefined;
  }

  send(message: SDKUserMessage): void {
    if (message.uuid) this.commands.add(message.uuid);
    this.incoming.push(message);
  }

  private completedCommand(event: SDKMessage): boolean {
    // The bundled CLI emits these receipts after result; this SDK's union omits them.
    const receipt = event as unknown as { type?: unknown; state?: unknown; command_uuid?: unknown; session_id?: unknown };
    if (receipt.type !== 'command_lifecycle' || receipt.state !== 'completed' ||
      receipt.session_id !== this.sessionId || typeof receipt.command_uuid !== 'string' ||
      !this.commands.has(receipt.command_uuid)) return false;
    this.commands.delete(receipt.command_uuid);
    return true;
  }

  private next(): Promise<IteratorResult<SDKMessage, void>> {
    this.iterator ??= this.query[Symbol.asyncIterator]();
    return this.iterator.next();
  }

  /** Breaking a turn's iterator must not call return() on the SDK's conversation.
   * `until` ends this turn's reading early; the unread event goes to the next turn. */
  async *events(until?: () => Promise<void> | undefined): AsyncGenerator<SDKMessage> {
    for (;;) {
      const next = (this.ahead ??= this.next());
      const release = until?.();
      const event = await (release ? Promise.race([next, release.then(() => undefined)]) : next);
      if (!event) return;
      this.ahead = undefined;
      if (event.done) {
        this.connected = false;
        return;
      }
      if (!this.completedCommand(event.value)) yield event.value;
    }
  }

  idle(): void {
    this.detach();
    // Drain bookkeeping between turns. Unsolicited work must never leak into a later reply.
    void this.watchIdle().catch(() => {
      void this.close().catch(() => {});
    });
  }

  private async watchIdle(): Promise<void> {
    while (this.isConnected && !this.binding) {
      const pending = (this.ahead ??= this.next());
      const event = await pending;
      if (this.binding) return; // The next turn now owns this read.
      this.ahead = undefined;
      if (event.done) {
        await this.close();
        return;
      }
      if (
        this.completedCommand(event.value) || event.value.type === 'rate_limit_event' ||
        (event.value.type === 'system' && event.value.subtype === 'status')
      )
        continue;
      await this.close();
    }
  }

  close(): Promise<void> {
    if (this.closing) return this.closing;
    this.connected = false;
    this.detach();
    this.incoming.end();
    this.closing = Promise.resolve().then(async () => {
      this.query.close();
      await this.query.return();
    });
    return this.closing;
  }
}
