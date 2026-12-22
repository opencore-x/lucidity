import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ConversationRefresh } from '@/hooks/useConversationRefresh';
import { COLORS } from '@/lib/theme';
import { useCodeColumn } from '@/components/native/lucidChatShared';
import type { AskMessage } from '@/hooks/useLucidAsk';
import type { OlderHistory } from '@/lib/historyPages';
import { hasEarlierIncompleteReply } from '@/lib/historyGap';

export function CodeHistoryRecovery({ refresh, olderHistory, rows, scheme }: {
  refresh?: ConversationRefresh;
  olderHistory?: OlderHistory;
  rows: readonly AskMessage[];
  scheme: 'light' | 'dark';
}) {
  const color = COLORS[scheme].foreground;
  const { content } = useCodeColumn();
  const earlier = olderHistory && olderHistory.status !== 'end' && hasEarlierIncompleteReply(rows, olderHistory.boundary)
    ? olderHistory : undefined;
  const loading = earlier ? earlier.status === 'loading' : refresh?.loading;
  const failed = earlier?.status === 'error';
  const label = loading ? earlier ? 'Checking earlier replies…' : 'Fetching messages…'
    : !refresh?.available ? 'Connect your computer to recover replies.'
      : failed ? 'Couldn’t check earlier replies.' : 'Some replies are incomplete.';
  const retryLabel = earlier ? failed ? 'Retry earlier replies' : 'Check earlier replies' : 'Retry message recovery';
  return (
    <View style={[styles.row, { width: content }]}>
      {loading ? <ActivityIndicator size="small" color={color} /> : null}
      <Text accessibilityLiveRegion="polite" style={[styles.status, { color }]}>{label}</Text>
      {refresh?.available ? (
        <Pressable accessibilityRole="button" accessibilityLabel={retryLabel} disabled={!!loading}
          onPress={earlier?.load ?? refresh.retry} style={[styles.retry, loading && styles.disabled]}>
          <Text style={{ color }}>{earlier && !failed ? 'Check earlier' : 'Retry'}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  status: { flex: 1, fontSize: 13, opacity: 0.75 },
  retry: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
  disabled: { opacity: 0.45 },
});
