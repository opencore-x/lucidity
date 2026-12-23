import { watchCodeOutput, type CodeOutputWatchOptions } from '@lucidity/shared/code-output-watch';
import type { RoomFrame } from '@lucidity/shared/room-client';

/** A scoped alternative to watchTurn for a turn already accepted by the daemon. */
export function watchDesktopCodeOutput(options: Omit<CodeOutputWatchOptions, 'deliver'>,
  onFrame: (frame: RoomFrame, signal: AbortSignal) => void | Promise<void>) {
  return watchCodeOutput({ ...options, deliver: (event, seq, signal) => onFrame({ ...event, seq }, signal) });
}
