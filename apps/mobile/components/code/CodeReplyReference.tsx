import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Reply, X } from 'lucide-react-native';
import type { CodeMessageReply } from '@/hooks/useCodeMessageReply';
import { useThemeColors } from '@/hooks/useColorScheme';
import type { ConversationSource } from '@lucidity/shared';

export function CodeReplyDraftPreview({ reply }: { reply: CodeMessageReply }) {
  const colors = useThemeColors();
  if (!reply.draft) return null;
  return (
    <View testID="code-reply-draft" style={[styles.draft, { backgroundColor: colors.card, borderColor: colors.border }]}>
      <Reply size={16} color={colors.foreground} />
      <View style={styles.content}>
        <Text style={{ color: colors.foreground, fontWeight: '600' }}>
          {!reply.matching ? 'Message reference' : reply.draft.role === 'assistant' ? 'Replying to Lucid' : 'Replying to your message'}
        </Text>
        {reply.matching && reply.draft.excerpt ? <Text numberOfLines={1} style={{ color: colors.mutedForeground }}>{reply.draft.excerpt}</Text> : null}
        {reply.notice && <Text accessibilityLiveRegion="polite" style={{ color: colors.mutedForeground }}>{reply.notice}</Text>}
        {reply.retry && <Pressable accessibilityRole="button" onPress={reply.retry} style={styles.action}>
          <Text style={{ color: colors.foreground }}>Try again</Text>
        </Pressable>}
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Remove message reference" onPress={reply.remove} style={styles.remove}>
        <X size={16} color={colors.foreground} />
      </Pressable>
    </View>
  );
}

export function SentCodeReplyReference({ source, onOpen, excerpt }: {
  source: ConversationSource;
  onOpen: (source: ConversationSource) => void;
  excerpt?: string;
}) {
  const colors = useThemeColors();
  return <Pressable accessibilityRole="button" accessibilityLabel="View original message"
    onPress={() => onOpen(source)} style={styles.reference}>
    <Reply size={14} color={colors.mutedForeground} />
    <Text numberOfLines={1} style={{ color: colors.mutedForeground, flexShrink: 1 }}>
      {excerpt || 'View original message'}
    </Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  draft: { flexDirection: 'row', alignItems: 'center', gap: 8, borderWidth: StyleSheet.hairlineWidth, borderRadius: 14, marginHorizontal: 8, paddingLeft: 12, paddingVertical: 4 },
  content: { flex: 1, gap: 2 },
  remove: { minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  action: { minHeight: 44, justifyContent: 'center', alignSelf: 'flex-start' },
  reference: { flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, alignSelf: 'flex-start', maxWidth: '100%' },
});
