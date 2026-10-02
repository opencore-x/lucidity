import { realpathSync } from 'node:fs';
import { resolve } from 'node:path';
import type { AgentExecutor, ExecutorRunInput } from './types.js';
import { abortError } from './liveTurns.js';

/** Shared across providers and callers, including scheduled and local chat work. */
export class ExecutionOwnership {
  private owners = new Map<string, Promise<void>>();

  async acquire(keys: string[], signal?: AbortSignal): Promise<() => void> {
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
  private keys(input: ExecutorRunInput): string[] {
    const session = input.resume ?? input.sessionId;
    return [
      ...(session ? [`session:${this.provider}:${session}`] : []),
      ...(input.cwd && input.permissionMode && !input.noTools ? [`workspace:${workspaceKey(input.cwd)}`] : []),
    ];
  }
  async run(input: ExecutorRunInput) {
    const release = await this.ownership.acquire(this.keys(input), input.signal);
    try { return await this.executor.run(input); } finally { release(); }
  }
  async *runStream(input: ExecutorRunInput) {
    const release = await this.ownership.acquire(this.keys(input), input.signal);
    try {
      if (!this.executor.runStream) throw new Error('This provider cannot stream.');
      yield* this.executor.runStream(input);
    } finally { release(); }
  }
  models() { return this.executor.models?.() ?? Promise.resolve([]); }
  commands(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) { return this.executor.commands?.(input) ?? Promise.resolve([]); }
  steer(id: string, text: string) { return this.executor.steer?.(id, text) ?? Promise.reject(new Error('Steering is unavailable.')); }
  interrupt(id: string) { return this.executor.interrupt?.(id) ?? Promise.resolve(false); }
  async dispose() { await this.executor.dispose?.(); }
}
