import { PROVIDER_ERROR_KINDS, type ProviderErrorKind } from './providerErrors.js';
import type { ComputerProvider } from './computer.js';

/**
 * The provider is retrying a failed request on its own, for up to a few minutes. Apps show it under
 * the orb until the turn's next frame. It is advisory: a daemon, relay or app that has never heard of
 * it still ends the turn with an ordinary done or error frame.
 */
export interface ProviderRetry {
  attempt: number;
  maxRetries: number;
  retryInMs: number;
  kind?: ProviderErrorKind;
  provider?: ComputerProvider;
}

/** The retry on a status frame, or nothing when the frame is malformed. */
export function providerRetryFromFrame(frame: { attempt?: unknown; maxRetries?: unknown; retryInMs?: unknown; kind?: unknown; provider?: unknown }): ProviderRetry | undefined {
  const { attempt, maxRetries, retryInMs } = frame;
  if (typeof attempt !== 'number' || !Number.isInteger(attempt) || attempt < 1 ||
    typeof maxRetries !== 'number' || !Number.isInteger(maxRetries) || maxRetries < attempt ||
    typeof retryInMs !== 'number' || !Number.isFinite(retryInMs) || retryInMs < 0) return undefined;
  const kind = PROVIDER_ERROR_KINDS.find((value) => value === frame.kind);
  const provider = frame.provider === 'claude' || frame.provider === 'codex' ? frame.provider : undefined;
  return { attempt, maxRetries, retryInMs, ...(kind ? { kind } : {}), ...(provider ? { provider } : {}) };
}

/** Whole seconds until the next attempt, counted from when the app received the frame. */
export function providerRetrySecondsLeft(retry: ProviderRetry, receivedAt: number, now: number): number {
  return Math.max(0, Math.ceil((receivedAt + retry.retryInMs - now) / 1000));
}

export function providerRetryText(retry: ProviderRetry, secondsLeft: number): string {
  const name = retry.provider === 'claude' ? 'Claude' : retry.provider === 'codex' ? 'Codex' : 'The agent';
  const what = retry.kind === 'connection' ? `Can’t reach ${name}`
    : retry.kind === 'busy' ? `${name} is busy`
      : retry.kind === 'usage_limit' ? `${name} is rate limited`
        : `${name} hit an error`;
  return `${what}, retrying (${retry.attempt} of ${retry.maxRetries}) ${secondsLeft > 0 ? `in ${secondsLeft}s` : 'now'}`;
}
