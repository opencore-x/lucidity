import { AsyncLocalStorage } from 'node:async_hooks';
import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { ExecutionGuards, AgentExecutor, ExecutorRunInput, SteeringOptions, ProviderRunRef, ProviderInspection } from './types.js';
import { abortError } from './liveTurns.js';

/** Shared across providers and callers, including scheduled and local chat work. */
export class ExecutionOwnership {
  private context = new AsyncLocalStorage<Set<string>>();

  async run<T>(keys: string[], action: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    const held = this.context.getStore() ?? new Set<string>();
    const release = await this.acquire(keys, signal);
    try { return await this.context.run(new Set([...held, ...keys]), action); }
    finally { release(); }
  }

  private owners = new Map<string, Promise<void>>();

  async acquire(keys: string[], signal?: AbortSignal): Promise<() => void> {
    keys = [...new Set(keys)].filter((key) => !this.context.getStore()?.has(key));
    for (;;) {
      if (signal?.aborted) throw abortError();
      const blocked = keys.flatMap((key) => this.owners.get(key) ?? []);
      if (!blocked.length) break;
      await new Promise<void>((resolve, reject) => {
        const abort = () => reject(abortError());
        signal?.addEventListener('abort', abort, { once: true });
        Promise.race(blocked).then(resolve, reject).finally(() => signal?.removeEventListener('abort', abort));
      });
    }
    let release!: () => void;
    const settled = new Promise<void>((resolve) => { release = resolve; });
    for (const key of keys) this.owners.set(key, settled);
    return () => {
      for (const key of keys) if (this.owners.get(key) === settled) this.owners.delete(key);
      release();
    };
  }
}

function workspaceKey(path: string): string {
  try { return realpathSync(path); } catch { return resolve(path); }
}

export class OwnedExecutor implements AgentExecutor {
  constructor(private readonly executor: AgentExecutor, private readonly provider: string, private readonly ownership: ExecutionOwnership) {}
  get name() { return this.executor.name; }
  get strictResume() { return this.executor.strictResume; }
  get recoveryCapability() { return this.executor.recoveryCapability; }
  inspect(ref: ProviderRunRef, options: ExecutionGuards & { cwd?: string; timeoutMs?: number } = {}): Promise<ProviderInspection> {
    return this.ownership.run([
      ...(ref.sessionId ? [`session:${this.provider}:${ref.sessionId}`] : []),
      ...(options.cwd ? [`workspace:${workspaceKey(options.cwd)}`] : []),
    ], () => {
      options.assertRoute?.();
      return this.executor.inspect?.(ref, options) ?? Promise.resolve({ status: 'unsupported', reason: 'Provider history inspection is unavailable.' });
    });
  }
  private keys(input: ExecutorRunInput): string[] {
    const session = input.resume ?? input.sessionId;
    return [
      ...(session ? [`session:${this.provider}:${session}`] : []),
      ...(input.cwd && input.permissionMode && !input.noTools ? [`workspace:${workspaceKey(input.cwd)}`] : []),
    ];
  }
  withOwnership<T>(input: ExecutorRunInput, action: () => Promise<T>): Promise<T> {
    return this.ownership.run(this.keys(input), action, input.signal);
  }
  async run(input: ExecutorRunInput) {
    const release = await this.ownership.acquire(this.keys(input), input.signal);
    try { input.assertRoute?.(); return await this.executor.run(input); } finally { release(); }
  }
  async *runStream(input: ExecutorRunInput) {
    const release = await this.ownership.acquire(this.keys(input), input.signal);
    try {
      input.assertRoute?.();
      if (!this.executor.runStream) throw new Error('This provider cannot stream.');
      yield* this.executor.runStream(input);
    } finally { release(); }
  }
  models() { return this.executor.models?.() ?? Promise.resolve([]); }
  mcpStatus(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) { return this.executor.mcpStatus?.(input) ?? Promise.reject(new Error('MCP status is unavailable.')); }
  usage(options?: import('./usage.js').UsageOptions) { return this.executor.usage?.(options) ?? Promise.reject(new Error('Usage is unavailable.')); }
  commands(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) { return this.executor.commands?.(input) ?? Promise.resolve([]); }
  steeringState(id: string) { return this.executor.steeringState?.(id) ?? 'unknown'; }
  steer(id: string, text: string, images?: ExecutorRunInput['images'], options?: SteeringOptions) { return this.executor.steer?.(id, text, images, options) ?? Promise.reject(new Error('Steering is unavailable.')); }
  interrupt(id: string) { return this.executor.interrupt?.(id) ?? Promise.resolve(false); }
  async dispose() { await this.executor.dispose?.(); }
}
