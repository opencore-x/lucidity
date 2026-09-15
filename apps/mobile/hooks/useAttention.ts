import * as React from 'react';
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

/**
 * The attention cards' read side (#320) — the cached boards plus a human "written 2h ago".
 *
 * Kept separate from {@link useAttentionStore} so the card never touches storage shape: when
 * boards grow structure (a priority, a deep link, an expiry), this is the one place that has to
 * change.
 *
 * Note the store is left alone when a board expires. Staleness is a function of the clock, not an
 * event, so it's computed on read — and keeping the text means a fresh push doesn't have to
 * arrive before the card can come back.
 */
export function useAttention(): { boards: AttentionBoardEntry[]; writtenAt: string | null } {
  const boards = useAttentionStore((s) => s.boards);
  const writtenAt = useAttentionStore((s) => s.writtenAt);

  if (!boards.length || !writtenAt) return { boards: [], writtenAt: null };

  const at = new Date(writtenAt);
  const age = Date.now() - at.getTime();
  // Also drops boards stamped in the future — the phone and the Mac skew, and a bad clock on
  // either end shouldn't pin a board on screen forever.
  if (Number.isNaN(age) || age < 0 || age > BOARD_MAX_AGE_MS) {
    return { boards: [], writtenAt: null };
  }

  return { boards, writtenAt: formatRelativeTime(at) };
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
