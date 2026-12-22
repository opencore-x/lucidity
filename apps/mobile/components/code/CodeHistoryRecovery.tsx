import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import type { ConversationRefresh } from '@/hooks/useConversationRefresh';
import { COLORS } from '@/lib/theme';
import { useCodeColumn } from '@/components/native/lucidChatShared';

export function CodeHistoryRecovery({ refresh, scheme }: {
  refresh?: ConversationRefresh;
  scheme: 'light' | 'dark';
}) {
  const color = COLORS[scheme].foreground;
  const { content } = useCodeColumn();
  const label = refresh?.loading ? 'Fetching messages…'
    : refresh?.available ? 'Some replies are incomplete.' : 'Connect your computer to recover replies.';
  return (
    <View style={[styles.row, { width: content }]}>
      {refresh?.loading ? <ActivityIndicator size="small" color={color} /> : null}
      <Text accessibilityLiveRegion="polite" style={[styles.status, { color }]}>{label}</Text>
      {refresh?.available && !refresh.loading ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Retry message recovery" onPress={refresh.retry} style={styles.retry}>
          <Text style={{ color }}>Retry</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44 },
  status: { flex: 1, fontSize: 13, opacity: 0.75 },
  retry: { minWidth: 44, minHeight: 44, justifyContent: 'center', alignItems: 'center' },
});
