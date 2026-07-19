import { useAttentionStore } from '@/stores/attentionStore';
import { formatRelativeTime } from '@/utils/helpers';

/**
 * The attention card's read side (#320) — the cached board plus a human "written 2h ago".
 *
 * Kept separate from {@link useAttentionStore} so the card never touches storage shape: when
 * boards grow structure (a priority, a deep link, an expiry), this is the one place that has to
 * change.
 */
export function useAttention(): { board: string | null; writtenAt: string | null } {
  const text = useAttentionStore((s) => s.text);
  const writtenAt = useAttentionStore((s) => s.writtenAt);

  return {
    board: text,
    writtenAt: writtenAt ? formatRelativeTime(new Date(writtenAt)) : null,
  };
}
