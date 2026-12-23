import { useCallback, useSyncExternalStore } from 'react';
import type { PersonMentionReport } from '../src/personMentions';

type Rendered = PersonMentionReport['first'];

// What each mounted message body actually rendered, so its header can avoid repeating a photo.
// A collapsed preview mounts no Markdown, so its message has no entry and keeps the full header.
const rendered = new Map<string, Rendered>();
const listeners = new Set<() => void>();

export function publishRenderedMentions(key: string, first?: Rendered) {
  const previous = rendered.get(key);
  if (first === undefined ? previous === undefined : previous && JSON.stringify(previous) === JSON.stringify(first)) return;
  if (first) rendered.set(key, first); else rendered.delete(key);
  for (const listener of listeners) listener();
}

const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function useRenderedMentions(key?: string): Rendered | undefined {
  const snapshot = useCallback(() => key ? rendered.get(key) : undefined, [key]);
  return useSyncExternalStore(subscribe, snapshot, snapshot);
}
