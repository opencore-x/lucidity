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

export function useAttentionPages(): DeckPage[] {
  const { boards, writtenAt } = useAttention();
  return boards.map(({ slot, board }) => ({
    id: `attention-${slot}`,
    title: board.label ?? 'Attention',
    render: () => <AttentionCard board={board} writtenAt={writtenAt} />,
  }));
}
