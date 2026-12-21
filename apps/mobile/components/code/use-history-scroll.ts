import * as React from 'react';
import type { OlderHistory } from '@/lib/historyPages';

const LOAD_DISTANCE = 240;

/** Admit one automatic page per upward gesture, including its momentum. A
 * short transcript also needs an explicit control when there is little room to drag. */
export function useHistoryScroll(history: OlderHistory | undefined, allRowsVisible: boolean) {
  const live = React.useRef({ history, allRowsVisible });
  live.current = { history, allRowsVisible };
  const gesture = React.useRef<{ start: number; scope?: string; requested: boolean } | undefined>(undefined);
  const [reachable, setReachable] = React.useState(true);
  const reachableRef = React.useRef(true);

  const start = React.useCallback((offset: number) => {
    gesture.current = { start: offset, scope: live.current.history?.scope, requested: false };
  }, []);
  const stop = React.useCallback(() => { gesture.current = undefined; }, []);
  const observe = React.useCallback((offset: number, content: number, viewport: number) => {
    const { history, allRowsVisible } = live.current;
    if (!history) return;
    const extent = Math.max(0, content - viewport);
    const next = extent <= LOAD_DISTANCE || offset <= 4;
    if (viewport > 0 && reachableRef.current !== next) {
      reachableRef.current = next;
      setReachable(next);
    }
    const drag = gesture.current;
    if (!drag || drag.scope !== history.scope || drag.requested || !allRowsVisible || history.status !== 'ready') return;
    if (offset > LOAD_DISTANCE || offset >= drag.start - 1) return;
    drag.requested = true;
    history.load();
  }, []);

  return { start, stop, observe, showControl: allRowsVisible && (reachable || history?.status === 'error') };
}
