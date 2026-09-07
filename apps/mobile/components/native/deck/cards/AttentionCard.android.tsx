import { StyleSheet, Text, View } from 'react-native';
import { CardShell, CARD_FG } from '../CardShell';
import { useAttention } from '@/hooks/useAttention';
import type { DeckPage } from '../types';
import type { AttentionBoardEntry } from '@/stores/attentionStore';

/**
 * Android twin of the attention board. `CardShell` resolves to its own Android twin through
 * the same relative import, so only the SwiftUI Text and Spacer need replacing here.
 *
 * `lineSpacing(5)` on iOS becomes `lineHeight: 16 + 5`. React Native's lineHeight is the whole
 * line box rather than the gap added between lines, so it has to include the font size.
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
      <Text style={styles.body}>{board.text}</Text>
      <View style={styles.spacer} />
    </CardShell>
  );
}

export function useAttentionPages(): DeckPage[] {
  const { boards, writtenAt } = useAttention();
  return boards.map((board, i) => ({
    id: `attention-${i}`,
    title: board.label ?? 'Attention',
    render: () => <AttentionCard board={board} writtenAt={writtenAt} />,
  }));
}

const styles = StyleSheet.create({
  body: { color: CARD_FG, fontSize: 16, fontWeight: '500', lineHeight: 21, alignSelf: 'stretch' },
  spacer: { flex: 1 },
});
