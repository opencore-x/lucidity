import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Check, CircleAlert, Clock3, Square } from 'lucide-react-native';
import type { LucidInvocationStatusProps } from '@/components/LucidInvocationStatus';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { lucidStatusText } from '@/lib/lucidInvocationView';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

export function LucidMessageStatus({ mine, ...props }: LucidInvocationStatusProps & { mine: boolean }) {
  const state = useLucidInvocation(props.run, props.rowId);
  const colors = COLORS[props.scheme];
  const { title, detail } = lucidStatusText(props.run, state.detail, mine, props.author, !!state.link);
  const Icon = props.run.status === 'queued' ? Clock3
    : props.run.status === 'completed' ? Check
    : props.run.status === 'stopped' ? Square : CircleAlert;
  const action = (label: string, accessibilityLabel: string, onPress: () => void, disabled = false) => (
    <Pressable accessibilityRole="button" accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled, busy: disabled }} disabled={disabled} onPress={onPress}
      style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
      <Text style={{ color: colors.foreground, fontFamily: FONTS.medium, fontSize: 13 }}>{label}</Text>
    </Pressable>
  );

  if (!state.visible) return null;
  return <View testID={`lucid-status-${props.rowId}`} style={{ gap: 2 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6 }}>
      {!state.reply ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28, flexShrink: 1 }}>
        {props.run.status === 'running'
          ? <ActivityIndicator size="small" color={colors.mutedForeground} />
          : <Icon size={14} color={colors.mutedForeground} />}
        <Text style={{ color: colors.mutedForeground, fontFamily: FONTS.medium, fontSize: 13, flexShrink: 1 }}>
          {title}
        </Text>
      </View> : null}
      {state.canStop ? action(state.stopping ? 'Stopping…' : props.run.status === 'queued' ? 'Cancel' : 'Stop',
        props.run.status === 'queued' ? 'Cancel Lucid request' : 'Stop Lucid', state.onStop, state.stopping) : null}
      {state.canOpenPrivate ? action('View private reply', 'View private reply', state.onPrivateReply) : null}
      {state.link ? action(state.reply ? 'View request' : 'View reply', state.link.label, () => props.onOpen(state.link!.id)) : null}
    </View>
    {detail ? <Text style={{ color: colors.mutedForeground, fontFamily: FONTS.regular, fontSize: 13, lineHeight: 19 }}>{detail}</Text> : null}
    {!state.reply && !mine ? <Text style={{ color: colors.mutedForeground, fontFamily: FONTS.regular, fontSize: 12 }}>
      Requested by {props.author}
    </Text> : null}
    {state.error ? <Text accessibilityRole="alert" style={{ color: colors.foreground, fontSize: 14 }}>{state.error}</Text> : null}
    {state.canFollowup || state.canRoute ? <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
      {state.canFollowup ? action('Private follow-up', 'Private follow-up', state.onFollowup) : null}
      {state.canRoute ? action('Repository and worktree', 'Repository and worktree', state.onRouting) : null}
    </View> : null}
  </View>;
}
