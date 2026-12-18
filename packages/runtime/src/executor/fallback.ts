import type { ProviderHealth } from '@lucidity/shared';
import { providerFailure } from './health.js';
import type { AgentExecutor, AgentProvider, ExecutorRunInput } from './types.js';

export interface ProviderMove {
  from: AgentProvider;
  to: AgentProvider;
  reason: 'login' | 'allowance';
}

export function fallbackGuard(executor: Pick<AgentExecutor, 'allowsAutomaticFallback'>, source: ExecutorRunInput) {
  return () => {
    source.assertRoute?.();
    if (executor.allowsAutomaticFallback?.(source) === false)
      throw new Error('Account routing changed before fallback. Retry the request.');
  };
}

function unavailable(health: ProviderHealth) {
  return health.auth === 'login_required' || health.allowance === 'exhausted';
}

/**
 * Lets an unattended job finish on the other provider when its own is signed out or out of
 * allowance. Off unless the owner opts in, because the job's text and billing move with it.
 *
 * The usual provider is always tried first: a rejected run costs nothing, and a job recovers by
 * itself once that provider is back, without anyone refreshing its health.
 */
export class ProviderFallback {
  constructor(
    private readonly deps: {
      executor: Pick<AgentExecutor, 'run' | 'allowsAutomaticFallback'>;
      enabled: () => boolean;
      provider: () => AgentProvider;
      health: (provider: AgentProvider) => ProviderHealth;
      /** Called after every finished run, with null when the job stayed on its usual provider. */
      onRun?: (job: string, move: ProviderMove | null) => void;
    },
  ) {}

  async run(job: string, input: ExecutorRunInput) {
    const from = input.provider ?? this.deps.provider();
    const source = { ...input, provider: from };
    const fallbackAllowed = this.deps.executor.allowsAutomaticFallback?.(source) !== false;
    try {
      const result = await this.deps.executor.run({ ...input, automaticFallback: false });
      this.deps.onRun?.(job, null);
      return result;
    } catch (error) {
      const reason = providerFailure(error)?.problem;
      const to = from === 'claude' ? 'codex' : 'claude';
      if (
        !this.deps.enabled() ||
        !fallbackAllowed ||
        this.deps.executor.allowsAutomaticFallback?.(source) === false ||
        input.resume ||
        input.signal?.aborted ||
        (reason !== 'login' && reason !== 'allowance') ||
        unavailable(this.deps.health(to))
      )
        throw error;
      // Model names belong to one provider, so the other uses its own configured defaults.
      const result = await this.deps.executor.run({
        ...input,
        automaticFallback: false,
        provider: to,
        accountId: undefined,
        assertRoute: fallbackGuard(this.deps.executor, source),
        model: undefined,
        effort: undefined,
      });
      this.deps.onRun?.(job, { from, to, reason });
      return result;
    }
  }
}
