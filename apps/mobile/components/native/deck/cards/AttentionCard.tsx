import { Text, Spacer } from '@expo/ui/swift-ui';
import { font, foregroundStyle, frame, lineSpacing } from '@/lib/ui/modifiers';
import { CardShell, CARD_FG } from '../CardShell';
import { useAttention } from '@/hooks/useAttention';
import type { DeckPage } from '../types';
import type { AttentionBoardEntry } from '@/stores/attentionStore';

/**
 * One attention board — the reason the Deck exists (#320).
 *
 * Lucid writes these: short prose about what matters right now, set large enough to read at a
 * glance on unlock. Sentences, not a dashboard of counters — the whole point is that it reads
 * like something a person wrote, so the styling stays deliberately plain.
 *
 * Content arrives from the daemon over the room socket and is cached on device, so a cold open
 * paints the last-known boards immediately instead of a spinner.
 */
export function AttentionCard({
  board,
  writtenAt,
}: {
  board: AttentionBoardEntry;
  writtenAt: string | null;
}) {
  return (
    <CardShell
      icon="sparkles"
      eyebrow={board.label ?? 'Attention'}
      trailing={writtenAt ?? undefined}>
      <Text
        modifiers={[
          font({ size: 25, weight: 'medium' }),
          foregroundStyle(CARD_FG),
          lineSpacing(5),
          frame({ maxWidth: Infinity, alignment: 'leading' }),
        ]}>
        {board.text}
      </Text>
      <Spacer />
    </CardShell>
  );
}

/**
 * Expands the cached boards into one Deck page each.
 *
 * An empty result is how the whole entry disappears — no boards means no pages, and the Deck
 * shows whatever else it has rather than a card saying "nothing here yet", which would spend a
 * swipe to tell you nothing. `useAttention` already drops boards past their expiry, so a stale
 * set vanishes the same way an absent one does.
 *
 * Page ids are positional. Boards are composed and replaced as a set, so there's no per-board
 * identity to preserve across a recompose — position is the only meaning `attention-1` has.
 */
export function useAttentionPages(): DeckPage[] {
  const { boards, writtenAt } = useAttention();

  return boards.map((board, i) => ({
    id: `attention-${i}`,
    title: board.label ?? 'Attention',
    render: () => <AttentionCard board={board} writtenAt={writtenAt} />,
  }));
}
