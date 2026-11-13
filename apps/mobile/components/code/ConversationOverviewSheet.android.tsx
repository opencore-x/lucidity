import * as React from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { BottomSheetBackdrop, BottomSheetModal, BottomSheetScrollView } from '@gorhom/bottom-sheet';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { FONTS } from '@/lib/fonts';
import { SURFACES } from '@/lib/androidTheme';
import { overviewTimestamp, type ConversationOverviewSheetProps } from './overviewTypes';

export function ConversationOverviewSheet({ visible, label, repoLabel, overview, status, loading, notice, onRetry, onOpenSources, onClose }: ConversationOverviewSheetProps) {
  const { colorScheme } = useColorScheme();
  const colors = SURFACES[colorScheme];
  const { fontScale } = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const modal = React.useRef<{ present: () => void; dismiss: () => void } | null>(null);
  const [expanded, setExpanded] = React.useState<string[]>([]);
  React.useEffect(() => {
    // Dismissing an unpresented modal leaves it in the library's closing state.
    // Pair each presentation with one cleanup, including screen unmounts.
    if (!visible) return;
    const sheet = modal.current;
    sheet?.present();
    return () => sheet?.dismiss();
  }, [visible]);
  const topics = overview ? [...overview.topics].reverse() : [];
  const updating = !notice && status === 'updating';
  const busy = !notice && (loading || updating);
  const feedback = updating ? (overview ? 'Updating activity…' : 'Creating activity…')
    : busy ? 'Loading activity…' : overview ? overviewTimestamp(overview.updatedAt) : 'Activity';
  return <BottomSheetModal ref={ref => { modal.current = ref; }} onDismiss={onClose}
    snapPoints={fontScale > 1.3 ? ['92%'] : ['55%', '92%']} enableDynamicSizing={false}
    backgroundStyle={{ backgroundColor: colors.card }} handleIndicatorStyle={{ backgroundColor: colors.muted }}
    backdropComponent={props => <BottomSheetBackdrop {...props} appearsOnIndex={0} disappearsOnIndex={-1} pressBehavior="close" />}>
    <View style={styles.header}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={[styles.topic, { color: colors.foreground }]}>{label}</Text>
        <Text style={[styles.meta, { color: colors.muted }]}>{repoLabel}</Text>
      </View>
      <Pressable accessibilityRole="button" accessibilityLabel="Close activity" onPress={onClose} style={styles.action}>
        <SfIcon name="xmark" size={20} color={colors.muted} />
      </Pressable>
    </View>
    <View style={styles.feedback}>
      {busy ? <ActivityIndicator size="small" color={colors.muted} /> : null}
      <Text accessibilityLiveRegion="polite" style={[styles.meta, { color: colors.muted, flex: 1 }]}>{feedback}</Text>
    </View>
    <BottomSheetScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + 32 }]}>
      {overview ? <View style={{ gap: 12 }}>
        <Text accessibilityRole="header" style={[styles.title, { color: colors.foreground }]}>{overview.title}</Text>
        <Text style={[styles.body, { color: colors.foreground }]}>{overview.summary}</Text>
        {!overview.sourceVersion ? <Text style={[styles.meta, { color: colors.muted }]}>Source links will appear when this overview is updated from saved messages.</Text> : null}
      </View> : null}
      {notice ? <View style={{ gap: 8 }}>
        <Text style={[styles.detail, { color: colors.muted }]}>{notice}</Text>
        {onRetry ? <Pressable accessibilityRole="button" onPress={onRetry} style={styles.retry}>
          <Text style={[styles.topic, { color: colors.accent }]}>Try again</Text>
        </Pressable> : null}
      </View> : !overview && !busy ? <Text style={[styles.body, { color: colors.muted }]}>
        An overview will appear after the first reply. It follows the conversation as its direction changes.
      </Text> : null}
      <View>
        {topics.map((topic, index) => {
          const topicKey = topic.id ?? `${index}:${topic.title}`;
          const open = index === 0 || expanded.includes(topicKey);
          const heading = <>
            <Text style={[styles.topic, { color: colors.foreground, flex: 1 }]}>{topic.title}</Text>
            {index === 0 ? <Text style={[styles.meta, { color: colors.muted }]}>Now</Text>
              : <SfIcon name={open ? 'chevron.down' : 'chevron.right'} size={14} color={colors.muted} />}
          </>;
          return <View key={topicKey} style={{ flexDirection: 'row', gap: 14 }}>
            {topics.length > 1 ? <View accessible={false} style={styles.marker}>
              <View style={[styles.dot, { borderColor: index === 0 ? colors.foreground : colors.muted,
                backgroundColor: index === 0 ? colors.foreground : 'transparent' }]} />
              {index < topics.length - 1 ? <View style={[styles.line, { backgroundColor: colors.outline }]} /> : null}
            </View> : null}
            <View style={{ flex: 1, paddingBottom: 24, gap: 8 }}>
              {index === 0 ? <View style={styles.topicHeader}>{heading}</View> : <Pressable accessibilityRole="button"
                accessibilityState={{ expanded: open }} accessibilityLabel={topic.title} style={styles.topicHeader}
                onPress={() => setExpanded(current => current.includes(topicKey) ? current.filter(id => id !== topicKey) : [...current, topicKey])}>
                {heading}
              </Pressable>}
              {open ? <View style={{ gap: 10 }}>
                <Text style={[styles.detail, { color: colors.muted }]}>{topic.summary}</Text>
                {topic.sources?.length && onOpenSources ? <Pressable accessibilityRole="button" style={styles.retry}
                  onPress={() => onOpenSources(topic.sources!)}>
                  <Text style={[styles.detail, { color: colors.accent }]}>Read original messages</Text>
                </Pressable> : null}
                {topic.decisions.map((decision, i) => {
                  const sources = topic.decisionSources?.[i];
                  const body = <>
                    <Text style={[styles.detail, { color: colors.muted }]}>·</Text>
                    <Text style={[styles.detail, { color: colors.foreground, flex: 1 }]}>{decision}</Text>
                    {sources?.length && onOpenSources ? <SfIcon name="arrow.up.right" size={14} color={colors.muted} /> : null}
                  </>;
                  return sources?.length && onOpenSources ? <Pressable key={i} accessibilityRole="button"
                    accessibilityLabel={`Read original decision: ${decision}`} onPress={() => onOpenSources(sources)}
                    style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48 }}>{body}</Pressable>
                    : <View key={i} style={{ flexDirection: 'row', gap: 8 }}>{body}</View>;
                })}
              </View> : null}
            </View>
          </View>;
        })}
      </View>
    </BottomSheetScrollView>
  </BottomSheetModal>;
}
const styles = StyleSheet.create({
  header: { paddingHorizontal: 24, paddingBottom: 12, flexDirection: 'row', alignItems: 'center', gap: 12 },
  content: { paddingHorizontal: 24, gap: 24 },
  title: { fontFamily: FONTS.bold, fontSize: 26 },
  body: { fontFamily: FONTS.regular, fontSize: 17 },
  topic: { fontFamily: FONTS.semibold, fontSize: 17 },
  detail: { fontFamily: FONTS.regular, fontSize: 15 },
  meta: { fontFamily: FONTS.regular, fontSize: 12 },
  action: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  retry: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start' },
  feedback: { minHeight: 36, paddingHorizontal: 24, paddingBottom: 16, flexDirection: 'row', alignItems: 'center', gap: 8 },
  topicHeader: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 },
  marker: { width: 12, alignItems: 'center', paddingTop: 20, gap: 8 },
  dot: { width: 8, height: 8, borderRadius: 4, borderWidth: 1 },
  line: { flex: 1, width: StyleSheet.hairlineWidth },
});
