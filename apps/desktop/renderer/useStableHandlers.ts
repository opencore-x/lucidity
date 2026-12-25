import { useLayoutEffect, useRef, useState } from 'react';

type Handlers = Record<string, (...args: never[]) => unknown>;

/** Handlers that keep their identity and run the newest closure, so a memoised child can skip renders. */
export function useStableHandlers<T extends Handlers>(handlers: T): T {
  const latest = useRef(handlers);
  useLayoutEffect(() => { latest.current = handlers; });
  const [stable] = useState(() => Object.fromEntries(Object.keys(handlers)
    .map(name => [name, (...args: never[]) => latest.current[name]!(...args)])) as T);
  return stable;
}
