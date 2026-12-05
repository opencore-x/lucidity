import { diskFailure } from '../diskSpace.js';
import type { TurnLogStore } from '../turnLog.js';

const terminalTypes = new Set(['done', 'error', 'cancelled']);

/** A durability failure stops owned work. Its uncertain outcome is reported only after release. */
export function publishDurably(
  logs: TurnLogStore,
  event: Record<string, unknown> & { requestId: string },
  inFlight: Map<string, AbortController>,
  send: (frame: unknown) => void,
): void {
  let frame: unknown;
  try {
    frame = logs.append(event.requestId, event);
  } catch (error) {
    diskFailure(error);
    for (const controller of inFlight.values()) controller.abort();
    if (terminalTypes.has(String(event.type)) && !inFlight.has(event.requestId)) {
      send({ type: 'error', requestId: event.requestId, code: 'durability_fault',
        message: "Computer storage failed. This turn's final outcome could not be saved. Free disk space and restart Lucidity, then inspect the workspace before retrying." });
      return;
    }
    throw error;
  }
  send(frame);
}
