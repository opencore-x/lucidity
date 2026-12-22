import { useLayoutEffect, useRef, useState } from 'react';
import { CONVERSATION_SEARCH_QUERY_LIMIT, type ConversationSearchRequest, type ConversationSearchResult } from '@lucidity/shared';
import { api } from './api';

export interface SavedConversationFindScope {
  workspaceId: string;
  revision: string;
  connection?: number;
  availability: 'ready' | 'offline' | 'unavailable' | 'loading';
}

type Context = Extract<ConversationSearchResult, { kind: 'occurrence' }>;
type Cursor = string | undefined;
type Page = { hits: string[]; from?: string; next?: string; previous: Cursor[]; partial: boolean };
const empty: Page = { hits: [], previous: [], partial: false };

export function useSavedConversationFind(scope: SavedConversationFindScope | undefined, query: string, earlier: boolean) {
  const { workspaceId, revision, availability, connection } = scope ?? {};
  const key = JSON.stringify([workspaceId, revision, availability, connection, query, earlier]);
  const [state, setState] = useState<{ key: string; page: Page; preview?: Context; searching?: boolean; opening?: boolean; failed?: boolean }>({
    key: '', page: empty,
  });
  const pending = useRef<{ token: string; cancelled?: boolean } | undefined>(undefined);
  const eligible = !!workspaceId && availability === 'ready' && earlier && !!query && query.length <= CONVERSATION_SEARCH_QUERY_LIMIT;
  const current = state.key === key ? state : { key, page: empty, searching: eligible };
  const cancel = () => {
    if (!pending.current) return;
    const operation = pending.current;
    operation.cancelled = true;
    pending.current = undefined;
    void api.request('cancelConversationSearch', { token: operation.token }).catch(() => {});
  };
  const request = (token: string, search: ConversationSearchRequest) =>
    api.request('conversationSearch', { workspaceId: workspaceId!, revision: revision!, token, search });

  const start = (work: (token: string, wanted: () => boolean) => Promise<void>) => {
    cancel();
    const operation = { token: crypto.randomUUID(), cancelled: false };
    pending.current = operation;
    const wanted = () => pending.current === operation && !operation.cancelled;
    void work(operation.token, wanted).catch(() => {
      if (wanted()) setState(previous => ({ ...previous, searching: false, opening: false, failed: true }));
    }).finally(() => {
      if (wanted()) pending.current = undefined;
    });
  };

  const scan = (from?: string, open?: 'first' | 'last', previous: Cursor[] = []) => {
    if (!eligible) return;
    const page = open ? current.page : empty;
    setState({ key, page, searching: true, preview: current.preview });
    start(async (token, wanted) => {
      let partial = page.partial;
      let before = from;
      while (wanted()) {
        const result = await request(token, { kind: 'scan', query, before });
        if (!wanted() || result.kind !== 'scan') return;
        partial ||= result.partial;
        if (result.hits.length || !result.nextBefore) {
          const nextPage = { hits: result.hits, from, next: result.nextBefore, partial, previous };
          if (open === 'first' && !result.hits.length) {
            setState({ key, page: { ...page, next: undefined, partial }, preview: current.preview });
            return;
          }
          const turnId = open === 'last' ? result.hits.at(-1) : result.hits[0];
          if (open && turnId) {
            setState({ key, page, preview: current.preview, opening: true });
            const context = await request(token, { kind: 'occurrence', query, turnId, index: open === 'last' ? 'last' : 0 });
            if (wanted() && context.kind === 'occurrence') setState({ key, page: nextPage, preview: context });
          } else setState({ key, page: nextPage });
          return;
        }
        if (before === result.nextBefore) throw new Error('Saved search cursor did not advance.');
        before = result.nextBefore;
      }
    });
  };

  useLayoutEffect(() => {
    if (!eligible) return;
    const timer = setTimeout(() => scan(), 220);
    return () => { clearTimeout(timer); cancel(); };
    // The key covers the query, active conversation, connection and coverage.
  }, [key]);

  const show = (turnId: string, index: number | 'last' = 0) => {
    if (!eligible || !turnId) return;
    setState({ ...current, opening: true, failed: false });
    start(async (token, wanted) => {
      const result = await request(token, { kind: 'occurrence', query, turnId, index });
      if (wanted() && result.kind === 'occurrence') setState({ key, page: current.page, preview: result });
    });
  };
  const leavePreview = () => {
    cancel();
    setState({ key, page: current.page });
  };
  const nextPage = () => scan(current.page.next, 'first', [...current.page.previous, current.page.from].slice(-32));
  const previousPage = () => scan(current.page.previous.at(-1), 'last', current.page.previous.slice(0, -1));
  return { ...current, eligible, show, scan, leavePreview, nextPage, previousPage };
}
