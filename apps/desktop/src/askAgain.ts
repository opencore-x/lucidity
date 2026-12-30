/** For a read that is safe to repeat. A request or reply lost to a failing connection would
 * otherwise hold a message for the whole request timeout, so ask again while nothing comes back.
 * The first answer or failure ends it. */
export function askAgain<T>(ask: (signal: AbortSignal) => Promise<T>, everyMs: number, signal: AbortSignal): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const done = new AbortController();
    const finish = (settle: () => void) => {
      if (done.signal.aborted) return;
      done.abort();
      clearInterval(timer);
      signal.removeEventListener('abort', stop);
      settle();
    };
    const stop = () => finish(() => reject(signal.reason));
    const send = () => void ask(done.signal).then(
      value => finish(() => resolve(value)),
      error => finish(() => reject(error)));
    const timer = setInterval(send, everyMs);
    signal.addEventListener('abort', stop, { once: true });
    send();
  });
}
