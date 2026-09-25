/** React Native's AbortSignal has no any(), timeout() or throwIfAborted(). */
export async function withRequestTimeout<T>(
  signal: AbortSignal,
  request: (signal: AbortSignal) => Promise<T>,
  timeoutMs = 20_000
): Promise<T> {
  const controller = new AbortController();
  const abort = () => controller.abort();
  const aborted = () => Object.assign(new Error('Request cancelled.'), { name: 'AbortError' });
  if (signal.aborted) throw aborted();
  signal.addEventListener('abort', abort, { once: true });
  const timer = setTimeout(abort, timeoutMs);
  try {
    const result = await request(controller.signal);
    if (controller.signal.aborted) throw aborted();
    return result;
  } finally {
    clearTimeout(timer);
    signal.removeEventListener('abort', abort);
  }
}
