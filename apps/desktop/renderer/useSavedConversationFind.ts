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
type Direction = 1 | -1;
type Page = { hits: string[]; direction: Direction; from?: string; next?: string };
const empty: Page = { hits: [], direction: 1 };

export function useSavedConversationFind(scope: SavedConversationFindScope | undefined, query: string, earlier: boolean) {
  const { workspaceId, revision, availability, connection } = scope ?? {};
  const key = JSON.stringify([workspaceId, revision, availability, connection, query, earlier]);
  const [state, setState] = useState<{ key: string; page: Page; preview?: Context; searching?: boolean; opening?: boolean; failed?: boolean }>({
    key: '', page: empty,
  });
  const [partialScope, setPartialScope] = useState<string>();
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

  const scan = (direction: Direction = 1, from?: string, open = false, onEnd?: () => void) => {
    if (!eligible) return;
    const page = open ? current.page : empty;
    setState({ key, page, searching: true, preview: current.preview });
    start(async (token, wanted) => {
      let cursor = from;
      while (wanted()) {
        const result = await request(token, direction > 0 ? { kind: 'scan', query, before: cursor }
          : { kind: 'scan-newer', query, after: cursor });
        if (!wanted() || (result.kind !== 'scan' && result.kind !== 'scan-newer')) return;
        if (result.partial) setPartialScope(key);
        const next = result.kind === 'scan' ? result.nextBefore : result.nextAfter;
        const turnId = result.hits[0];
        if (!turnId && next) {
          if (cursor === next) throw new Error('Saved search cursor did not advance.');
          cursor = next;
          continue;
        }
        if (!turnId && onEnd) {
          onEnd();
          return;
        }
        const hits = direction > 0 ? result.hits : [...result.hits].reverse();
        const nextPage = { hits, direction, from, next };
        if (open && turnId) {
          setState({ key, page, preview: current.preview, opening: true });
          const context = await request(token, { kind: 'occurrence', query, turnId, index: direction > 0 ? 0 : 'last' });
          if (wanted() && context.kind === 'occurrence') setState({ key, page: nextPage, preview: context });
        } else setState({ key, page: nextPage });
        return;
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
  const enter = (direction: Direction, onEnd?: () => void) => {
    if (direction > 0 && current.page.direction > 0 && !current.page.from && current.page.hits.length)
      show(current.page.hits[0]!);
    else scan(direction, undefined, true, onEnd);
  };
  const step = (direction: Direction, onEnd: () => void) => {
    const preview = current.preview;
    if (!preview || current.searching || current.opening) return;
    const index = preview.index + direction;
    if (index >= 0 && index < preview.total) {
      show(preview.turnId, index);
      return;
    }
    const neighbor = current.page.hits[current.page.hits.indexOf(preview.turnId) + direction];
    if (neighbor) {
      show(neighbor, direction > 0 ? 0 : 'last');
      return;
    }
    // On a direction change, seek from the selected turn. Replaying a page
    // from its old cursor can rebuild a different page under the time budget.
    const cursor = current.page.direction === direction ? current.page.next : preview.turnId;
    if (cursor) scan(direction, cursor, true, onEnd);
    else onEnd();
  };
  return { ...current, partial: partialScope === key, eligible, scan, enter, step, leavePreview };
}
