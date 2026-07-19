import { useAttentionStore } from '@/stores/attentionStore';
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
 * The attention card's read side (#320) — the cached board plus a human "written 2h ago".
 *
 * Kept separate from {@link useAttentionStore} so the card never touches storage shape: when
 * boards grow structure (a priority, a deep link, an expiry), this is the one place that has to
 * change.
 *
 * Note the store is left alone when a board expires. Staleness is a function of the clock, not an
 * event, so it's computed on read — and keeping the text means a fresh push doesn't have to
 * arrive before the card can come back.
 */
export function useAttention(): { board: string | null; writtenAt: string | null } {
  const text = useAttentionStore((s) => s.text);
  const writtenAt = useAttentionStore((s) => s.writtenAt);

  if (!text || !writtenAt) return { board: null, writtenAt: null };

  const at = new Date(writtenAt);
  const age = Date.now() - at.getTime();
  // Also drops a board stamped in the future — the phone and the Mac skew, and a bad clock on
  // either end shouldn't pin a board on screen forever.
  if (Number.isNaN(age) || age < 0 || age > BOARD_MAX_AGE_MS) {
    return { board: null, writtenAt: null };
  }

  return { board: text, writtenAt: formatRelativeTime(at) };
}
