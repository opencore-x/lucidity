/** How long a resumed run has to produce its first event before we treat the
 *  `--resume` handle as dead and retry fresh. A dead handle hangs silently.
 *
 *  This MUST be at least the phone's own first-token timeout for the matching
 *  surface, or we abandon a resume the phone is still happily awaiting — start a
 *  fresh, memoryless `claude -p` session, and silently wipe the conversation
 *  (the phone adopts the new session id and never learns its context is gone).
 *  The executor only yields on the first assistant token (a `content_block_delta`),
 *  so this window is really a time-to-first-token bound; a resumed turn that plans
 *  or reads before answering legitimately needs the full budget. This value pairs
 *  with the pod chat's `DEFAULT_FIRST_TOKEN_TIMEOUT` (30s) in the mobile roomClient;
 *  see `RESUME_CODE_FIRST_OUTPUT_MS` for the (longer) coding budget. */
export const RESUME_FIRST_OUTPUT_MS = 30_000;

/** First-output deadline for a resumed *coding* turn. Coding turns plan, read
 *  files, and run tools before their first token, so the phone budgets 90s
 *  (`CODE_FIRST_TOKEN_TIMEOUT` in the mobile roomClient); the daemon must be at
 *  least as patient or it silently swaps in a fresh session mid-conversation.
 *  A genuinely dead handle still falls back to fresh — just after this window,
 *  where the phone's own timeout + lost/recover grace already cover the wait. */
export const RESUME_CODE_FIRST_OUTPUT_MS = 90_000;

/** First-output budget for a resumed coding turn whose Claude Code session is CONFIRMED
 *  present on disk (see `claudeSessionExists`). A live handle's slow first token is the
 *  session planning/reading before it answers, not a dead handle hanging — and the phone
 *  keeps the turn recoverable for 30 min (`LOST_GRACE_MS` in the mobile roomClient) — so
 *  wait far longer before conceding a memoryless fresh restart (#107). Only an UNBACKED
 *  handle (pruned, or created under a different cwd) keeps the tight
 *  `RESUME_CODE_FIRST_OUTPUT_MS` bound, since that one really can hang silently forever. */
export const RESUME_CODE_LIVE_FIRST_OUTPUT_MS = 10 * 60_000;

/** Idle window for a streaming turn once output has started: reset on every
 *  streamed event, so an actively-producing run is NEVER capped — only one that
 *  emits nothing for this long is treated as hung. Deliberately generous: a coding
 *  turn's silent tool call (a build/test run streams no events while it works)
 *  must not trip it. This replaces the executor's whole-turn wall-clock cap, which
 *  killed legitimately long coding turns at 120s (and leaked the abort text). */
export const STREAM_IDLE_MS = 10 * 60_000;

/** True for the AbortError a killed `claude -p` throws. Node's spawn-abort emits an
 *  Error named `AbortError` whose message is the literal "The operation was aborted"
 *  (code `ABORT_ERR`); the executor rethrows it verbatim. Callers use this to make
 *  sure that raw text can never reach the phone as a turn error. */
export function isAbortError(err: unknown): boolean {
  return err instanceof Error && (err.name === 'AbortError' || err.message === 'The operation was aborted');
}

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
 * one of two ways: it either emits nothing and never completes (a silent hang, so a
 * plain `for await` waits forever instead of ending empty), or `claude --resume`
 * errors out fast ("No conversation found with session ID: …") and the stream THROWS
 * before a single event. Both self-heal paths (`ask`, `code`) key their "retry fresh"
 * on an *empty* stream, so either failure defeats them: a hang sticks the turn, and a
 * pre-output throw surfaces a dead-handle error the user can't act on. This normalises
 * both into "produced no output" so the caller retries fresh — but only when the caller
 * marks the attempt recoverable (`recoverErrors`, set on the resumed attempt). The final
 * fresh attempt leaves it unset, so its pre-output error is a genuine failure and surfaces
 * rather than vanishing into a silent no-op.
 *
 * This gives the resumed attempt `deadlineMs` to produce its first event. Once one
 * arrives the first-output deadline is cleared; the run then either proceeds
 * untouched (no `idleMs`) or — when `idleMs` is given — is held to an *idle* deadline
 * that RE-ARMS on every event, so an actively-streaming turn is never capped and only
 * a run that goes fully silent for `idleMs` is aborted. Aborting (first-output miss,
 * idle timeout, or the user's linked `signal`) makes the underlying stream THROW an
 * AbortError rather than end quietly. We catch that and return with `sawOutput` false
 * (nothing streamed) or true (streamed then went idle) — never surfacing the abort.
 *
 * `signal` is the turn's own cancel signal (stop button / shutdown). If the user
 * cancels, the attempt aborts too; the caller must not retry, so check
 * `signal.aborted` before self-healing.
 */
export async function consumeResumed<T>(
  makeStream: (signal: AbortSignal | undefined) => AsyncIterable<T>,
  onEvent: (ev: T) => void | Promise<void>,
  opts: {
    signal: AbortSignal | undefined;
    deadlineMs: number;
    idleMs?: number;
    /**
     * Set on a RESUMED attempt: a throw *before any output* is treated as a dead handle
     * (return false → caller retries fresh) instead of propagating. Left unset for the
     * final FRESH attempt, whose pre-output error is genuine and must surface, so it isn't
     * swallowed into a silent no-op. A throw AFTER output began always propagates either way.
     */
    recoverErrors?: boolean;
    /** Managed providers never turn a failed resume into a new conversation. */
    strict?: boolean;
  },
): Promise<boolean> {
  const attempt = new AbortController();
  const link = () => attempt.abort();
  opts.signal?.addEventListener('abort', link, { once: true });
  let sawOutput = false;
  const arm = (ms: number): ReturnType<typeof setTimeout> => setTimeout(() => attempt.abort(), ms);
  let timer: ReturnType<typeof setTimeout> | undefined = arm(opts.deadlineMs);
  try {
    for await (const ev of makeStream(combineSignals(opts.signal, attempt.signal))) {
      if (timer) clearTimeout(timer); // first event clears the first-output deadline (a live handle)
      // With an idle window, re-arm on every event so the deadline guards only
      // against going silent, not against running long. Without one, the run
      // proceeds unbounded once it starts (original first-output-only behaviour).
      timer = opts.idleMs !== undefined ? arm(opts.idleMs) : undefined;
      sawOutput = true;
      await onEvent(ev);
    }
  } catch (err) {
    // Three kinds of throw reach here. (1) Our abort — the first-output deadline firing or
    // the user's linked `signal` — makes the underlying stream throw an AbortError; swallow it
    // and return `sawOutput` so the caller self-heals (a dead handle retries fresh; a user
    // cancel is caught by the caller's own `signal.aborted` guard). (2) On a resumed attempt
    // (`recoverErrors`), a throw BEFORE any output — `claude --resume` erroring because the
    // session was pruned or was created under a different cwd ("No conversation found"), which
    // throws instead of hanging so our deadline never fires — is treated as a dead handle too:
    // swallow it and return false so the caller retries fresh, rather than surfacing an
    // unactionable dead-handle error. (3) Anything else — a genuine error, or any error after
    // output began — propagates (retrying a turn that already streamed would double it, and a
    // fresh attempt's pre-output error is the real failure to report).
    if (opts.strict && attempt.signal.aborted && !opts.signal?.aborted) throw new Error('The agent stopped responding. The conversation and workspace were preserved.');
    const deadResumeHandle = !!opts.recoverErrors && !sawOutput;
    if (!attempt.signal.aborted && !deadResumeHandle) throw err;
  } finally {
    if (timer) clearTimeout(timer);
    opts.signal?.removeEventListener('abort', link);
  }
  if (opts.strict && !sawOutput && !opts.signal?.aborted) throw new Error('The agent produced no output. The conversation was preserved.');
  return sawOutput;
}
