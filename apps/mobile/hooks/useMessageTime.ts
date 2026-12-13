import { useSyncExternalStore } from 'react';

// One local clock for visible identities, independent of transcript streaming and network reads.
const listeners = new Set<() => void>();
let timer: ReturnType<typeof setInterval> | undefined;
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  timer ??= setInterval(() => listeners.forEach(notify => notify()), 60_000);
  return () => {
    listeners.delete(listener);
    if (!listeners.size) { clearInterval(timer); timer = undefined; }
  };
};
const minuteNow = () => Math.floor(Date.now() / 60_000) * 60_000;
export const useMessageTime = () => useSyncExternalStore(subscribe, minuteNow, minuteNow);
