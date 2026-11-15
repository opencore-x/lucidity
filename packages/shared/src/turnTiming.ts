export interface TurnTiming { startedAt?: number; finishedAt?: number }
export interface TurnTimingFrame { type?: unknown; state?: unknown; at?: unknown }
const executionEvents = new Set(['session', 'delta', 'tool_call', 'compaction', 'coding_progress', 'approval_request', 'artifact']);
const terminalEvents = new Set(['done', 'error', 'cancelled']);

/** Use daemon timestamps, never the time a client receives or replays a frame. */
export function applyTurnTiming<T extends TurnTiming>(timing: T, frame: TurnTimingFrame): T {
  if (typeof frame.at !== 'number' || !Number.isFinite(frame.at) || frame.at < 0) return timing;
  const starts = executionEvents.has(String(frame.type)) || (frame.type === 'queue_state' && frame.state === 'running');
  if (starts && (timing.startedAt === undefined || frame.at < timing.startedAt))
    return { ...timing, startedAt: frame.at };
  if (terminalEvents.has(String(frame.type)) && timing.finishedAt === undefined)
    return { ...timing, finishedAt: frame.at };
  return timing;
}

export function turnElapsedSeconds(timing: TurnTiming, now = Date.now()): number | undefined {
  if (timing.startedAt === undefined) return undefined;
  return Math.max(0, Math.floor(((timing.finishedAt ?? now) - timing.startedAt) / 1000));
}
