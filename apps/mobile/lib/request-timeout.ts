/** React Native's AbortSignal has no any(), timeout() or throwIfAborted(). */
export async function withRequestTimeout<T>(
  signal: AbortSignal,
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 20_000
): Promise<T> {
  const controller = new AbortController();
  const aborted = () => Object.assign(new Error('Request cancelled.'), { name: 'AbortError' });
  if (signal.aborted) throw aborted();
  let rejectAbort!: (reason: Error) => void;
  const cancelled = new Promise<never>((_resolve, reject) => { rejectAbort = reject; });
  const abort = () => { controller.abort(); rejectAbort(aborted()); };
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    // Authentication and response decoding can stall before or after fetch. Bound
    // the whole operation even when that work does not observe AbortSignal.
    const result = await Promise.race([request(controller.signal), cancelled]);
    if (controller.signal.aborted) throw aborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
