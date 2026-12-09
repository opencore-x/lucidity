import { RoomRequestTimeoutError } from '@lucidity/shared/room-client';

/**
 * A missing reply is not proof that a change failed, and "check the result before trying again"
 * gives the person nothing to do. Read the result back a few times instead: a change that landed
 * settles silently, and only one that never shows up is reported.
 */
export async function settleLostReply(error: unknown, landed: () => Promise<boolean>, failure: string,
  options: { retryMs?: number; stopped?: () => boolean } = {}): Promise<void> {
  if (!(error instanceof RoomRequestTimeoutError) || error.readOnly) throw error;
  const base = options.retryMs ?? 2000;
  for (const wait of [0, base, base * 2.5, base * 5]) {
    if (wait) await new Promise(resolve => setTimeout(resolve, wait));
    if (options.stopped?.()) throw error;
    try { if (await landed()) return; } catch { /* The next read tries again. */ }
  }
  throw new Error(failure);
}
