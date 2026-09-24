import { parseAgentCommand } from '@lucidity/shared';
import { randomUUID } from 'node:crypto';
import type { ExecutorRunInput } from './types.js';

export function abortError(): Error {
  return Object.assign(new Error('The operation was aborted'), {
    name: 'AbortError',
  });
}

/** Request-scoped ownership. Control calls never wait behind the work queue. */
export class LiveTurns {
  private turns = new Map<
    string,
    { abort: () => void; steer: (text: string) => Promise<void> }
  >();

  open(input: ExecutorRunInput, steer: (text: string) => Promise<void>) {
    const id = input.requestId ?? randomUUID();
    if (id && this.turns.has(id))
      throw new Error('This request is already running.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (input.signal?.aborted) abort();
    else input.signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      abort();
    }, input.timeoutMs ?? 120_000);
    if (id) this.turns.set(id, { abort, steer });
    return {
      controller,
      check: () => {
        if (timedOut) throw new Error('The agent turn timed out.');
        if (controller.signal.aborted) throw abortError();
      },
      close: () => {
        clearTimeout(timer);
        input.signal?.removeEventListener('abort', abort);
        if (id) this.turns.delete(id);
        abort();
      },
    };
  }

  async steer(id: string, text: string): Promise<void> {
    const turn = this.turns.get(id);
    if (!turn)
      throw new Error(
        'This turn is no longer running. Queue a new message instead.',
      );
    if (!text.trim()) throw new Error('A correction cannot be empty.');
    if (parseAgentCommand(text))
      throw new Error('Send commands after the current response finishes.');
    await turn.steer(text);
  }

  interrupt(id: string): boolean {
    const turn = this.turns.get(id);
    if (!turn) return false;
    turn.abort();
    return true;
  }

  dispose(): void {
    for (const turn of this.turns.values()) turn.abort();
    this.turns.clear();
  }
}
