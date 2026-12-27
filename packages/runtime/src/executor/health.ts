import type { ProviderHealth } from '@lucidity/shared';
import type { ExecutionGuards, AgentExecutor, ExecutorRunInput, SteeringOptions, ProviderRunRef, ProviderInspection } from './types.js';
import { ProviderError } from './providerError.js';

export function providerFailure(
  error: unknown,
): Pick<ProviderHealth, 'auth' | 'allowance' | 'problem'> | undefined {
  if (error instanceof Error && error.name === 'AccountPolicyError') return undefined;
  if (error instanceof ProviderError && error.kind) {
    if (error.kind === 'usage_limit') return { auth: 'authenticated', allowance: 'exhausted', problem: 'allowance' };
    if (error.kind === 'sign_in') return { auth: 'login_required', allowance: 'unknown', problem: 'login' };
    return undefined;
  }
  // Errors without a structured type still fall back to their wording.
  const cause = error instanceof Error && error.cause instanceof Error ? ` ${error.cause.message}` : '';
  const message = (error instanceof Error ? error.message : String(error)) + cause;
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
  // A failed thread, command, model, or workspace says nothing about account readiness.
  return undefined;
}

/** Observes the same adapter used by interactive and scheduled work. No probe inference. */
export class HealthAwareExecutor implements AgentExecutor {
  readonly strictResume = true;
  private state: ProviderHealth = { auth: 'unknown', allowance: 'unknown' };
  private listeners = new Set<() => void>();
  private check: Promise<import('./types.js').ExecutorModel[]> | undefined;
  private mcpChecks = new Map<string, Promise<import('@lucidity/shared').AgentMcpServer[]>>();
  constructor(private readonly executor: AgentExecutor) {}
  get name() {
    return this.executor.name;
  }
  get recoveryCapability() { return this.executor.recoveryCapability; }
  inspect(ref: ProviderRunRef, options?: ExecutionGuards & { cwd?: string; timeoutMs?: number }): Promise<ProviderInspection> {
    return this.executor.inspect?.(ref, options) ?? Promise.resolve({ status: 'unsupported', reason: 'Provider history inspection is unavailable.' });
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
    ) {
      const failure = providerFailure(error);
      if (failure) this.update(failure);
    }
  }
  async models() {
    if (this.check) return this.check;
    if (this.state.auth !== 'authenticated')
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
        const failure = providerFailure(error);
        if (failure) this.update(failure);
        else if (this.state.auth !== 'authenticated')
          this.update({ auth: 'unknown', allowance: 'unknown', problem: 'unavailable' });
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
  async usage(options?: import('./usage.js').UsageOptions) {
    if (!this.executor.usage) throw new Error('Usage is unavailable.');
    return this.executor.usage(options);
  }
  async mcpStatus(input?: ExecutionGuards & Pick<ExecutorRunInput, 'cwd' | 'permissionMode' | 'mcp'>) {
    if (!this.executor.mcpStatus) throw new Error('MCP status is unavailable for this provider.');
    // A second caller may have a different policy even with identical JSON.
    if (input?.assertCodexIdentity || input?.assertRoute) return this.executor.mcpStatus(input);
    const key = JSON.stringify(input ?? {});
    const pending = this.mcpChecks.get(key);
    if (pending) return pending;
    const check = this.executor.mcpStatus(input).finally(() => this.mcpChecks.delete(key));
    this.mcpChecks.set(key, check);
    return check;
  }
  withOwnership<T>(input: ExecutorRunInput, action: () => Promise<T>): Promise<T> {
    return this.executor.withOwnership ? this.executor.withOwnership(input, action) : action();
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
  steeringState(id: string) { return this.executor.steeringState?.(id) ?? 'unknown'; }
  steer(requestId: string, text: string, images?: ExecutorRunInput['images'], options?: SteeringOptions) {
    if (!this.executor.steer)
      return Promise.reject(new Error('Steering is unavailable.'));
    return this.executor.steer(requestId, text, images, options);
  }
  async interrupt(requestId: string) {
    return (await this.executor.interrupt?.(requestId)) ?? false;
  }
  async dispose() {
    await this.executor.dispose?.();
  }
}
