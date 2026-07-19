import { useNoticeStore } from '@/stores/noticeStore';
import { formatRelativeTime } from '@/utils/helpers';

/**
 * The notice card's read side (#320) — the cached notice plus a human "written 2h ago".
 *
 * Kept separate from {@link useNoticeStore} so the card never touches storage shape: when the
 * daemon push lands and notices grow structure (a priority, a deep link, an expiry), this is the
 * one place that has to change.
 */
export function useNotice(): { notice: string | null; writtenAt: string | null } {
  const text = useNoticeStore((s) => s.text);
  const writtenAt = useNoticeStore((s) => s.writtenAt);

  return {
    notice: text,
    writtenAt: writtenAt ? formatRelativeTime(new Date(writtenAt)) : null,
  };
}
