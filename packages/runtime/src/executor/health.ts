import type { ProviderHealth } from '@lucidity/shared';
import type { AgentExecutor, ExecutorRunInput } from './types.js';

export function providerFailure(
  error: unknown,
): Pick<ProviderHealth, 'auth' | 'allowance' | 'problem'> {
  const message = error instanceof Error ? error.message : String(error);
  if (
    /quota|rate.?limit|usage.?limit|allowance|insufficient.*credit|limit.*reached/i.test(
      message,
    )
  )
    return {
      auth: 'authenticated',
      allowance: 'exhausted',
      problem: 'allowance',
    };
  if (
    /login|sign.?in|authenticat|oauth|unauthorized|token.*expir|subscription.*auth/i.test(
      message,
    )
  )
    return { auth: 'login_required', allowance: 'unknown', problem: 'login' };
  return { auth: 'unknown', allowance: 'unknown', problem: 'unavailable' };
}

/** Observes the same adapter used by interactive and scheduled work. No probe inference. */
export class HealthAwareExecutor implements AgentExecutor {
  readonly strictResume = true;
  private state: ProviderHealth = { auth: 'unknown', allowance: 'unknown' };
  private listeners = new Set<() => void>();
  private check: Promise<import('./types.js').ExecutorModel[]> | undefined;
  constructor(private readonly executor: AgentExecutor) {}
  get name() {
    return this.executor.name;
  }
  health(): ProviderHealth {
    return { ...this.state };
  }
  subscribe(listener: () => void) {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }
  private update(state: ProviderHealth) {
    this.state = { ...state, checkedAt: new Date().toISOString() };
    for (const listener of this.listeners) listener();
  }
  private failed(error: unknown, signal?: AbortSignal) {
    if (
      !signal?.aborted &&
      !(error instanceof Error && error.name === 'AbortError')
    )
      this.update(providerFailure(error));
  }
  async models() {
    if (this.check) return this.check;
    this.update({ ...this.state, auth: 'checking' });
    this.check = (async () => {
      try {
        if (!this.executor.models)
          throw new Error('Provider checks are unavailable.');
        const models = await this.executor.models();
        // These adapters check subscription authentication before model discovery.
        // Discovery has no inference and proves nothing about remaining allowance.
        this.update({ auth: 'authenticated', allowance: 'unknown' });
        return models;
      } catch (error) {
        this.failed(error);
        throw error;
      } finally {
        this.check = undefined;
      }
    })();
    return this.check;
  }
  async commands(input?: Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) {
    return (await this.executor.commands?.(input)) ?? [];
  }
  async run(input: ExecutorRunInput) {
    try {
      const result = await this.executor.run(input);
      this.update({ auth: 'authenticated', allowance: 'available' });
      return result;
    } catch (error) {
      this.failed(error, input.signal);
      throw error;
    }
  }
  async *runStream(input: ExecutorRunInput) {
    try {
      if (!this.executor.runStream)
        throw new Error('Streaming is unavailable.');
      for await (const event of this.executor.runStream(input)) {
        if (event.type === 'done')
          this.update({ auth: 'authenticated', allowance: 'available' });
        yield event;
      }
    } catch (error) {
      this.failed(error, input.signal);
      throw error;
    }
  }
  steer(requestId: string, text: string) {
    if (!this.executor.steer)
      return Promise.reject(new Error('Steering is unavailable.'));
    return this.executor.steer(requestId, text);
  }
  async interrupt(requestId: string) {
    return (await this.executor.interrupt?.(requestId)) ?? false;
  }
  async dispose() {
    await this.executor.dispose?.();
  }
}
