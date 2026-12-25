import type { ComputerProvider } from '@lucidity/shared';

/** A message whose provider could not be reached before anything ran. It stays an
 * ordinary queued message, so it can still be edited, removed and reordered. */
export interface Waiting {
  provider: ComputerProvider;
  since: number;
  attempts: number;
  /** It waited too long to run unasked. The queue is paused until someone resumes it. */
  expired?: boolean;
}

export type TurnHold = (failure: { provider: ComputerProvider; certain: boolean }) => Promise<boolean>;

export interface OfflineOptions {
  reachable: (provider: ComputerProvider) => Promise<boolean>;
  expiryMs?: number;
  /** Multiplies every retry delay. Tests shrink it. */
  unitMs?: number;
}

export const OFFLINE_EXPIRY_MS = 24 * 60 * 60_000;
export const WAITING_MESSAGE = 'Waiting for internet. This will run when you’re back online.';
export const EXPIRED_MESSAGE = 'Not sent. This waited 24 hours for a connection. Resume the queue to send it, or remove it.';

/** The error code of a turn whose provider connection was lost after it had started.
 * It is never run again, and the messages behind it wait for the person. */
export const CONNECTION_LOST = 'connection_lost';
export const LOST_MESSAGE = 'Paused: the connection was lost partway through the previous turn. Check what it changed, then resume the queue from your computer or remove the message.';

/** Seconds before the first check after each failed attempt. */
const FIRST_CHECK = [5, 15, 60, 300];

export function retryPlan(attempts: number) {
  return {
    first: FIRST_CHECK[Math.min(attempts, FIRST_CHECK.length) - 1]!,
    /** Between checks while the provider stays unreachable. */
    longest: 10,
    /** Try anyway after this long, in case the check itself is what fails (a proxy, say). */
    anyway: Math.min(600 * 2 ** (attempts - 1), 3600),
  };
}
