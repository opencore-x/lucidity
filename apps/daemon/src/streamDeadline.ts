/** How long a resumed run has to produce its first event before we treat the
 *  `--resume` handle as dead and retry fresh. A dead handle hangs silently. */
export const RESUME_FIRST_OUTPUT_MS = 15_000;

/** Combine two abort signals into one that fires when either does. */
export function combineSignals(a?: AbortSignal, b?: AbortSignal): AbortSignal | undefined {
  if (!a) return b;
  if (!b) return a;
  const controller = new AbortController();
  if (a.aborted || b.aborted) {
    controller.abort();
  } else {
    const abort = () => controller.abort();
    a.addEventListener('abort', abort, { once: true });
    b.addEventListener('abort', abort, { once: true });
  }
  return controller.signal;
}

/**
 * Consume a *resumed* Claude Code run with a first-output deadline.
 *
 * A dead `--resume` handle (its session was pruned, or predates a cwd change) fails
 * silently: the process emits nothing and never completes, so a plain `for await`
 * hangs forever instead of ending empty. Both self-heal paths (`ask`, `code`) key
 * their "retry fresh" on an *empty* stream, so a hang defeats them and the turn
 * sticks — the phone spins with a working stop button but never an answer.
 *
 * This gives the resumed attempt `deadlineMs` to produce its first event. Once one
 * arrives the deadline is cancelled and the run proceeds to completion untouched; if
 * none does, the attempt is aborted — which makes the underlying stream THROW an
 * AbortError rather than end quietly. We catch that and return with `sawOutput` false,
 * turning the hang into the same empty-stream signal the caller already retries on.
 *
 * `signal` is the turn's own cancel signal (stop button / shutdown). If the user
 * cancels, the attempt aborts too; the caller must not retry, so check
 * `signal.aborted` before self-healing.
 */
export async function consumeResumed<T>(
  makeStream: (signal: AbortSignal | undefined) => AsyncIterable<T>,
  onEvent: (ev: T) => void | Promise<void>,
  opts: { signal: AbortSignal | undefined; deadlineMs: number },
): Promise<boolean> {
  const attempt = new AbortController();
  const link = () => attempt.abort();
  opts.signal?.addEventListener('abort', link, { once: true });
  let sawOutput = false;
  let timer: ReturnType<typeof setTimeout> | undefined = setTimeout(() => attempt.abort(), opts.deadlineMs);
  try {
    for await (const ev of makeStream(combineSignals(opts.signal, attempt.signal))) {
      if (timer) {
        clearTimeout(timer); // first sign of life → let the run finish at its own pace
        timer = undefined;
      }
      sawOutput = true;
      await onEvent(ev);
    }
  } catch (err) {
    // Aborting the attempt — our first-output deadline firing, or the user's `signal`
    // linked in — makes the underlying stream THROW an AbortError rather than simply end.
    // Swallow that so we return `sawOutput` (false) and the caller self-heals: a dead
    // resume handle retries fresh; a user cancel is caught by the caller's own
    // `signal.aborted` guard (no retry, no error). Anything NOT from our abort is a
    // genuine failure and must propagate.
    if (!attempt.signal.aborted) throw err;
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', link);
  }
  return sawOutput;
}
