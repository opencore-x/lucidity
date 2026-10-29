import { ActivityIndicator, Pressable, ScrollView, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import type { RecallReadResult } from '@lucidity/shared';
import { useThemeColors } from '@/hooks/useColorScheme';
import { FONTS } from '@/lib/fonts';
import { sourceDisplayText } from '@/lib/recallSources';

export function RecallSource({ pages, loading, error, notice, onRetry, onMore }: {
  pages: RecallReadResult[]; loading?: boolean; error?: string; notice?: string; onRetry?: () => void; onMore?: () => void;
}) {
  const colors = useThemeColors(), insets = useSafeAreaInsets();
  const failed = pages.find(p => p.status !== 'available');
  const available = !failed && !notice && pages[0]?.status === 'available' ? pages[0] : undefined;
  const doc = available ? { ...available.document, text: pages.flatMap(p => p.status === 'available' ? [p.document.text] : []).join('') } : undefined;
  const body = { fontFamily: FONTS.regular, fontSize: 17, color: colors.foreground };
  return <ScrollView style={{ flex: 1, backgroundColor: colors.background }} contentContainerStyle={{ padding: 24, paddingBottom: insets.bottom + 24, gap: 20 }}>
    {notice || error || failed ? <Text style={body}>{notice ?? error ?? failed?.message}</Text> : null}
    {loading ? <ActivityIndicator accessibilityLabel="Reading source" /> : null}
    {doc ? <View style={{ gap: 16 }}>
      <Text accessibilityRole="header" style={[body, { fontFamily: FONTS.semibold, fontSize: 22 }]}>{doc.title}</Text>
      <Text style={[body, { color: colors.mutedForeground }]}>{doc.authority === 'live' ? 'Current record' : doc.authority === 'derived' ? 'Summary · read original messages to verify' : 'Original source'}</Text>
      {doc.recordedAt ? <Text style={[body, { fontSize: 13, color: colors.mutedForeground }]}>{new Date(doc.recordedAt).toLocaleString()}</Text> : null}
      <Text selectable style={body}>{sourceDisplayText(doc)}</Text>
    </View> : null}
    {onMore && doc ? <Pressable onPress={onMore} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={[body, { fontFamily: FONTS.semibold }]}>Read more</Text>
    </Pressable> : null}
    {onRetry ? <Pressable onPress={onRetry} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }}>
      <Text style={[body, { fontFamily: FONTS.semibold }]}>Read again</Text>
    </Pressable> : null}
  </ScrollView>;
}
