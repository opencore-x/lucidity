import * as React from 'react';
import { useQueries, useQueryClient } from '@tanstack/react-query';
import { tasksApi } from '@/api/tasks';
import { isTaskFinished, taskKey } from '@/hooks/taskCache';
import { pendingTaskDeletions } from '@/lib/pendingTaskDeletions';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useAttentionStore, type AttentionBoardEntry } from '@/stores/attentionStore';
import { formatRelativeTime } from '@/utils/helpers';

/**
 * How old a board may get before it stops being shown at all (#320).
 *
 * A board is a reading of *today*. Once it's a day old its priorities are yesterday's, and a card
 * presenting them at a glance is worse than no card — the reader has no reason to doubt it. The
 * Mac being asleep overnight is the ordinary way this happens, not an edge case.
 */
export const BOARD_MAX_AGE_MS = 24 * 60 * 60 * 1000;

/** One board and where it sat in the set Lucid wrote. */
export interface AttentionSlot {
  /** Page ids and dismissals key on this position, so it has to survive a sibling being hidden. */
  slot: number;
  board: AttentionBoardEntry;
}

function isFresh(writtenAt: string | null): writtenAt is string {
  if (!writtenAt) return false;
  const age = Date.now() - new Date(writtenAt).getTime();
  // Also drops boards stamped in the future — the phone and the Mac skew, and a bad clock on
  // either end shouldn't pin a board on screen forever.
  return !Number.isNaN(age) && age >= 0 && age <= BOARD_MAX_AGE_MS;
}

/**
 * The attention cards' read side (#320) — the cached boards plus a human "written 2h ago".
 *
 * Kept separate from {@link useAttentionStore} so the card never touches storage shape: when
 * boards grow structure (a priority, a deep link, an expiry), this is the one place that has to
 * change.
 *
 * Note the store is left alone when a board expires. Staleness is a function of the clock, not an
 * event, so it's computed on read — and keeping the text means a fresh push doesn't have to
 * arrive before the card can come back. A board whose task has since been finished is dropped
 * the same way, on read.
 */
export function useAttention(): { boards: AttentionSlot[]; writtenAt: string | null } {
  const stored = useAttentionStore((s) => s.boards);
  const writtenAt = useAttentionStore((s) => s.writtenAt);
  const boards = isFresh(writtenAt) ? stored : [];
  const finished = useFinishedTasks(boards);

  if (!boards.length || !writtenAt) return { boards: [], writtenAt: null };

  return {
    boards: boards.flatMap((board, slot) =>
      board.taskId && finished.has(board.taskId) ? [] : [{ slot, board }]
    ),
    writtenAt: formatRelativeTime(new Date(writtenAt)),
  };
}

/**
 * The boards' tasks that have been completed or deleted since Lucid wrote about them.
 *
 * Boards are composed a few times a day, so one routinely outlives its task, and a card asking
 * you to do something you just ticked off reads as the app not listening. Each task is fetched on
 * its own because that is the only way to see one no list here has loaded, or a change made on
 * the Mac. The decision itself reads the whole cache (see `isTaskFinished`), so a toggle on this
 * phone hides the card on its optimistic patch rather than after the round trip.
 */
function useFinishedTasks(boards: AttentionBoardEntry[]): Set<string> {
  const queryClient = useQueryClient();
  const ids = [...new Set(boards.flatMap((board) => (board.taskId ? [board.taskId] : [])))];
  useQueries({
    queries: ids.map((id) => ({ queryKey: taskKey(id), queryFn: () => tasksApi.find(id) })),
  });
  const subscribe = React.useCallback(
    (onChange: () => void) => queryClient.getQueryCache().subscribe(onChange),
    [queryClient]
  );
  // A string, so the many cache events that don't touch these tasks don't re-render the Deck.
  const finished = React.useSyncExternalStore(subscribe, () =>
    ids
      .filter((id) => pendingTaskDeletions.has(id) || isTaskFinished(queryClient, id))
      .join(' ')
  );
  return new Set(finished ? finished.split(' ') : []);
}

/**
 * Fetch side of the attention board (#320) — what the Dashboard calls to ask for one.
 *
 * Two different asks, deliberately. On mount it does the cheap fetch: the daemon answers from its
 * own cache when it composed recently, so opening the app repeatedly doesn't spend a model turn
 * each time. Pull-to-refresh passes `refresh`, which forces Lucid to actually write a new board.
 *
 * Both are best-effort. A failed fetch leaves the cached board alone rather than clearing the
 * card — the Mac being asleep shouldn't wipe what Lucid last said.
 */
export function useAttentionFetch(enabled = true): { refresh: () => Promise<void> } {
  const setAttention = useAttentionStore((s) => s.setAttention);

  const fetchBoard = React.useCallback(
    (refresh: boolean) =>
      new Promise<void>((resolve) => {
        const client = getSharedRoomClient();
        if (!client) return resolve();
        client.attention(
          (reply) => {
            if (reply?.boards.length) setAttention(reply.boards, reply.writtenAt);
            resolve();
          },
          { refresh },
          () => resolve() // offline / daemon down → keep the cached board
        );
      }),
    [setAttention]
  );

  // The cheap one, on mount. The daemon decides whether that costs a turn.
  React.useEffect(() => {
    if (enabled) void fetchBoard(false);
  }, [fetchBoard, enabled]);

  const refresh = React.useCallback(
    () => (enabled ? fetchBoard(true) : Promise.resolve()),
    [fetchBoard, enabled]
  );
  return { refresh };
}
