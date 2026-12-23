import { watchCodeOutput, type CodeOutputWatchOptions } from '@lucidity/shared/code-output-watch';
import type { CodeOutputEvent } from '@lucidity/shared/code-output';

/** A scoped alternative to RoomClient.pull. Use the same handle for subsequent pulls. */
export function pullMobileCodeOutput(options: Omit<CodeOutputWatchOptions, 'deliver'>,
  onOutput: (event: CodeOutputEvent, seq: number, signal: AbortSignal) => void | Promise<void>) {
  return watchCodeOutput({ ...options, deliver: onOutput });
}
