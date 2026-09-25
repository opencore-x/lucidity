/**
 * Runs Kokoro's forward passes one at a time.
 *
 * executorch allows one pass at a time and nothing aborts a pass already running. It doesn't queue
 * a second one either: `useTextToSpeech` refuses it with "The model is currently generating", and
 * the sentence it was for is skipped. Two things left a pass running when the next reply started:
 * the warm-up the moment the model loads, and a reply cut off mid-sentence by the next one.
 *
 * The hook decides "generating" from React state, which only clears when it re-renders after a
 * pass. So each pass waits for the one before it to settle, and then for `busy()` to say the hook
 * has caught up. If it never does, the pass runs anyway and its caller's retry takes over.
 */
export function oneAtATime<A extends unknown[], R>(
  run: (...args: A) => Promise<R>,
  busy: () => boolean,
  { pollMs = 16, maxWaitMs = 1000 } = {}
): (...args: A) => Promise<R> {
  let last: Promise<unknown> = Promise.resolve();
  return (...args) => {
    const next = last.then(async () => {
      for (let waited = 0; busy() && waited < maxWaitMs; waited += pollMs) {
        await new Promise((resolve) => setTimeout(resolve, pollMs));
      }
      return run(...args);
    });
    last = next.catch(() => {});
    return next;
  };
}
