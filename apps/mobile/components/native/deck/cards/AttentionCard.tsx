import { CardShell } from '../CardShell';
import { CardStatement } from '../CardStatement';
import { useAttentionCardAction } from '@/hooks/useAttentionCardAction';
import { useAttention } from '@/hooks/useAttention';
import { attentionCardStatement } from '@/lib/dashboardCards';
import type { DeckPage } from '../types';
import type { AttentionBoardEntry } from '@/stores/attentionStore';

/** Lucid's short summary, cached on device, with an action for the task it refers to. */
export function AttentionCard({
  board,
  writtenAt,
}: {
  board: AttentionBoardEntry;
  writtenAt: string | null;
}) {
  const action = useAttentionCardAction(board.taskId);
  return (
    <CardShell
      icon="checklist"
      eyebrow={board.label ?? 'Attention'}
      trailing={writtenAt ?? undefined}
      action={action}>
      <CardStatement>{attentionCardStatement(board)}</CardStatement>
    </CardShell>
  );
}

/**
 * Expands the cached boards into one Deck page each.
 *
 * An empty result is how the whole entry disappears — no boards means no pages, and the Deck
 * shows whatever else it has rather than a card saying "nothing here yet", which would spend a
 * swipe to tell you nothing. `useAttention` already drops boards past their expiry, so a stale
 * set vanishes the same way an absent one does, and it drops a board whose task is finished.
 *
 * Page ids are positional. Boards are composed and replaced as a set, so there's no per-board
 * identity to preserve across a recompose — position is the only meaning `attention-1` has.
 */
export function useAttentionPages(): DeckPage[] {
  const { boards, writtenAt } = useAttention();

  return boards.map(({ slot, board }) => ({
    id: `attention-${slot}`,
    title: board.label ?? 'Attention',
    render: () => <AttentionCard board={board} writtenAt={writtenAt} />,
  }));
}
