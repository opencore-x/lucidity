import {
  CODE_OUTPUT_LEASE_MS, CodeOutputPageSchema, CodeOutputPullSchema, isCodeOutputTerminal, projectCodeOutput,
  sameCodeOutputScope, type CodeOutputEvent, type CodeOutputPull, type CodeOutputReply, type CodeOutputSession,
} from './codeOutput.js';

export type CodeOutputRoute = {
  /** Disconnect only. Revocation invalidates the verified session, even across routes. */
  disconnected: AbortSignal;
  /** Bound the transport response and correlate it to this request. Send output pulls only. */
  pull(request: CodeOutputPull, signal: AbortSignal): Promise<unknown>;
};

function untilAbort<T>(signal: AbortSignal, task: () => Promise<T>): Promise<T | undefined> {
  if (signal.aborted) return Promise.resolve(undefined);
  return new Promise((resolve, reject) => {
    const clear = () => signal.removeEventListener('abort', stop);
    const stop = () => { clear(); resolve(undefined); };
    signal.addEventListener('abort', stop, { once: true });
    void Promise.resolve().then(() => signal.aborted ? undefined : task()).then(resolve, reject)
      .finally(clear);
  });
}

export type CodeOutputWatchOptions = {
  enabled?: boolean;
  session: CodeOutputSession;
  sinceSeq: number;
  /** Ordered authenticated candidates. The ordinary unscoped relay pull is outside this API. */
  routes(): readonly CodeOutputRoute[];
  current(): boolean;
  deliver(event: CodeOutputEvent, seq: number, signal: AbortSignal): void | Promise<void>;
};
type WatchResult = { state: 'complete' | 'unavailable' | 'denied' | 'history-required' | 'stopped'; sinceSeq: number };

/** One cursor and one in-flight page across route changes. Reinvoke resume after a disconnect. */
export function watchCodeOutput(options: CodeOutputWatchOptions) {
  if (!options.enabled) return;
  const { session } = options;
  const pull = CodeOutputPullSchema.parse({ scope: session.scope, sinceSeq: options.sinceSeq });
  let cursor = pull.sinceSeq;
  let finished: WatchResult['state'] | undefined;
  let pending: Promise<WatchResult> | undefined;
  const lifetime = new AbortController();
  const now = Date.now();
  const duration = session.expiresAt - now;
  const stop = () => lifetime.abort();
  const valid = session.permission === 'code-output' && Number.isSafeInteger(session.expiresAt) &&
    duration > 0 && duration <= CODE_OUTPUT_LEASE_MS && !session.signal.aborted;
  const validUntil = session.expiresAt;
  if (valid) session.signal.addEventListener('abort', stop, { once: true });
  const timer = valid ? setTimeout(stop, duration) : undefined;
  timer?.unref?.();
  function close() {
    stop();
    clearTimeout(timer);
    session.signal.removeEventListener('abort', stop);
  }
  const live = () => valid && !lifetime.signal.aborted && Date.now() < validUntil && options.current();

  async function fetchPage(): Promise<unknown> {
    for (const route of options.routes()) {
      if (!live()) return { state: 'denied' };
      if (route.disconnected.aborted) continue;
      // A detached transport may still resolve its old request. Stop awaiting it immediately.
      const attempt = new AbortController();
      const cancel = () => attempt.abort();
      lifetime.signal.addEventListener('abort', cancel, { once: true });
      route.disconnected.addEventListener('abort', cancel, { once: true });
      try {
        const scope = { ...pull.scope, workspace: { ...pull.scope.workspace } };
        const reply = await untilAbort(attempt.signal, () => route.pull({ scope, sinceSeq: cursor }, attempt.signal));
        if (!live()) return { state: 'denied' };
        const state = (reply as Partial<CodeOutputReply> | undefined)?.state;
        if (state === 'denied' || state === 'history-required') return reply;
        if (route.disconnected.aborted || state === 'unavailable') continue;
        return reply;
      } catch {
        if (!live() || !route.disconnected.aborted) return { state: 'denied' };
      } finally {
        lifetime.signal.removeEventListener('abort', cancel);
        route.disconnected.removeEventListener('abort', cancel);
      }
    }
    return { state: 'unavailable' };
  }

  async function drain(): Promise<WatchResult['state']> {
    while (live()) {
      const raw = await fetchPage();
      if (!live()) break;
      const state = (raw as Partial<CodeOutputReply> | undefined)?.state;
      if (state === 'unavailable' || state === 'denied' || state === 'history-required') return state;
      const page = CodeOutputPageSchema.safeParse(raw);
      if (!page.success || !sameCodeOutputScope(pull.scope, page.data.scope) || page.data.sinceSeq !== cursor) return 'denied';
      const { frames, terminal } = page.data;
      const events: (CodeOutputEvent | undefined)[] = [];
      for (const [index, frame] of frames.entries()) {
        if (frame.seq !== cursor + index + 1) return 'history-required';
        const event = frame.event === undefined ? undefined : projectCodeOutput(frame.event);
        if (frame.event !== undefined && (!event || event.requestId !== pull.scope.requestId)) return 'denied';
        if (!!(event && isCodeOutputTerminal(event)) !== (terminal && index === frames.length - 1)) return 'denied';
        events.push(event);
      }
      for (const [index, event] of events.entries()) {
        if (!live()) return 'stopped';
        const delivery = event && options.deliver(event, frames[index]!.seq, lifetime.signal);
        if (delivery) {
          const acknowledged = delivery.then(() => true);
          void acknowledged.catch(() => {});
          if (!await untilAbort(lifetime.signal, () => acknowledged)) return 'stopped';
        }
        cursor = frames[index]!.seq;
      }
      if (!live()) return 'stopped';
      if (terminal) return 'complete';
      if (frames.length === 0) {
        let idle: ReturnType<typeof setTimeout> | undefined;
        await untilAbort(lifetime.signal, () => new Promise<void>(resolve => { idle = setTimeout(resolve, 100); }));
        clearTimeout(idle);
      }
    }
    return lifetime.signal.aborted ? 'stopped' : 'denied';
  }

  return {
    get sinceSeq() { return cursor; },
    close,
    resume(): Promise<WatchResult> {
      if (finished) return Promise.resolve({ state: finished, sinceSeq: cursor });
      if (!pending) pending = drain().catch((): WatchResult['state'] => 'denied').then(state => {
        if (state !== 'unavailable') { finished = state; close(); }
        return { state, sinceSeq: cursor };
      }).finally(() => { pending = undefined; });
      return pending;
    },
  };
}
