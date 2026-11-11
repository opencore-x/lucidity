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
  private disposed = false;
  private turns = new Map<
    string,
    { abort: () => void; steer: (text: string, images?: ExecutorRunInput['images']) => Promise<void>; settled: Promise<void> }
  >();

  open(input: ExecutorRunInput, steer: (text: string, images?: ExecutorRunInput['images']) => Promise<void>) {
    if (this.disposed) throw new Error('The provider is shutting down.');
    const id = input.requestId ?? randomUUID();
    if (id && this.turns.has(id))
      throw new Error('This request is already running.');
    const controller = new AbortController();
    const abort = () => controller.abort();
    if (input.signal?.aborted) abort();
    else input.signal?.addEventListener('abort', abort, { once: true });
    let timedOut = false;
    const timer = input.timeoutMs === null ? undefined : setTimeout(() => {
      timedOut = true;
      abort();
    }, input.timeoutMs ?? 120_000);
    let settle!: () => void;
    const settled = new Promise<void>((resolve) => { settle = resolve; });
    this.turns.set(id, { abort, steer, settled });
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
        settle();
      },
    };
  }

  async steer(id: string, text: string, images?: ExecutorRunInput['images']): Promise<void> {
    const turn = this.turns.get(id);
    if (!turn)
      throw new Error(
        'This turn is no longer running. Queue a new message instead.',
      );
    if (!text.trim()) throw new Error('A correction cannot be empty.');
    if (parseAgentCommand(text))
      throw new Error('Send commands after the current response finishes.');
    await turn.steer(text, images);
  }

  interrupt(id: string): boolean {
    const turn = this.turns.get(id);
    if (!turn) return false;
    turn.abort();
    return true;
  }

  async dispose(): Promise<void> {
    this.disposed = true;
    const active = [...this.turns.values()];
    for (const turn of active) turn.abort();
    await Promise.all(active.map((turn) => turn.settled));
  }
}
