import { providerRetrySecondsLeft, providerRetryText, type ProviderRetry } from '@lucidity/shared';

/** A retry as the phone received it: when it arrived, and the frame's sequence number. */
export type RetryNotice = ProviderRetry & { at: number; seq?: number };

/**
 * What to show under the orb while the provider retries a failed request. Only the latest frame
 * counts: once the turn's sequence moves past the retry, the line is gone. A message with no
 * retry, or one from a daemon that never sends them, has nothing to show.
 */
export function retryLine(message: { retrying?: RetryNotice; lastSeq?: number }, now: number = Date.now()): string | undefined {
  const retry = message.retrying;
  if (!retry || retry.seq === undefined || retry.seq !== message.lastSeq) return undefined;
  return providerRetryText(retry, providerRetrySecondsLeft(retry, retry.at, now));
}
