import type { HistoryPages, HistoryPageBoundary, HistoryPageStatus } from '@lucidity/shared';
import * as React from 'react';
import { useFocusEffect } from 'expo-router';

export function historyKey(account: string | null | undefined, computer: string | undefined,
  repo: string, worker?: string) {
  return JSON.stringify([account, computer, repo, worker]);
}

export type OlderHistory = {
  scope: string;
  status: HistoryPageStatus;
  boundary?: HistoryPageBoundary;
  load: () => void;
};

export function useOlderHistory(pages: HistoryPages, scope: string | undefined,
  revision: string | undefined): OlderHistory | undefined {
  const focused = React.useRef<{ pages: HistoryPages; scope?: string; revision?: string } | undefined>(undefined);
  useFocusEffect(React.useCallback(() => {
    focused.current = { pages, scope, revision };
    return () => { focused.current = undefined; };
  }, [pages, scope, revision]));
  const snapshot = React.useCallback(() => scope ? pages.status(scope) : 'end', [pages, scope]);
  const status = React.useSyncExternalStore(pages.subscribe, snapshot);
  const boundary = React.useSyncExternalStore(pages.subscribe,
    React.useCallback(() => scope ? pages.boundary(scope) : undefined, [pages, scope]));
  const load = React.useCallback(() => {
    const view = focused.current;
    if (scope && view?.scope === scope && view.pages === pages && view.revision === revision)
      void pages.loadOlder(scope, () => focused.current === view);
  }, [pages, scope, revision]);
  return scope ? { scope: JSON.stringify([scope, revision]), status, boundary, load } : undefined;
}
