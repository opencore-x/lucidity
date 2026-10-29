import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import type { ConversationSourceResult } from '@lucidity/shared';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';

export interface SourceMessageState { data?: ConversationSourceResult; loading?: boolean; error?: string; }

export function ConversationSources({ messages, notice, onRetry, bottomInset = 0 }: {
  messages: SourceMessageState[]; notice?: string; onRetry?: () => void; bottomInset?: number;
}) {
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  return <ScrollView style={{ flex: 1, backgroundColor: colors.background }}
    contentContainerStyle={{ padding: 24, paddingBottom: Math.max(insets.bottom, bottomInset) + 24, gap: 24 }}>
    {notice ? <Text style={[styles.body, { color: colors.mutedForeground }]}>{notice}</Text> : null}
    {messages.map((message, index) => {
      const source = message.data;
      return <View key={index} style={{ gap: 12 }}>
        {message.loading ? <ActivityIndicator accessibilityLabel="Reading original message" /> : null}
        {message.error ? <Text style={[styles.body, { color: colors.mutedForeground }]}>{message.error}</Text> : null}
        {source?.status === 'available' ? <>
          <Text accessibilityRole="header" style={[styles.label, { color: colors.foreground }]}>
            {source.role === 'user' ? source.source.kind === 'steering' ? 'You · Follow-up' : 'You' : 'Lucid'}
          </Text>
          {source.source.recordedAt ? <Text style={[styles.meta, { color: colors.mutedForeground }]}>
            {new Date(source.source.recordedAt).toLocaleString()}
          </Text> : null}
          <Text selectable style={[styles.body, { color: colors.foreground }]}>{source.text}</Text>
        </> : source ? <Text style={[styles.body, { color: colors.mutedForeground }]}>{source.message}</Text> : null}
      </View>;
    })}
    {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={[styles.label, { color: colors.foreground }]}>Read again</Text>
    </Pressable> : null}
  </ScrollView>;
}
const styles = StyleSheet.create({
  body: { fontFamily: FONTS.regular, fontSize: 17 },
  label: { fontFamily: FONTS.semibold, fontSize: 17 },
  meta: { fontFamily: FONTS.regular, fontSize: 13 },
});
