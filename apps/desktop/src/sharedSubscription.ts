/** Cross an expensive transport once, then fan out locally. Release it when the
 * last consumer leaves so remounts cannot accumulate transport listeners. */
export function sharedSubscription<T>(connect: (listener: (event: T) => void) => () => void,
  reportError: (error: unknown) => void) {
  const listeners = new Set<(event: T) => void>();
  let disconnect: (() => void) | undefined;
  return (listener: (event: T) => void) => {
    // Separate registrations of the same callback still have independent lives.
    const registration = (event: T) => listener(event);
    listeners.add(registration);
    disconnect ??= connect(event => {
      for (const current of [...listeners]) {
        if (!listeners.has(current)) continue;
        try { current(event); } catch (error) { reportError(error); }
      }
    });
    return () => {
      listeners.delete(registration);
      if (!listeners.size) { disconnect?.(); disconnect = undefined; }
    };
  };
}
