import { ActivityIndicator, Pressable, Text, View } from 'react-native';
import { Check, CircleAlert, Clock3, Square } from 'lucide-react-native';
import type { LucidInvocationStatusProps } from '@/components/LucidInvocationStatus';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

export function LucidMessageStatus({ mine, ...props }: LucidInvocationStatusProps & { mine: boolean }) {
  const state = useLucidInvocation(props.run, props.rowId);
  const colors = COLORS[props.scheme];
  const titles = {
    queued: 'Lucid is waiting',
    running: 'Lucid is working',
    completed: state.link ? 'Lucid replied' : 'Lucid finished',
    stopped: 'Lucid stopped',
    failed: 'Lucid couldn’t reply',
    invalidated: 'Lucid couldn’t continue',
  };
  const standardDetails: Record<string, string | null> = {
    'Waiting for your computer. Lucid will start when it connects.': mine
      ? 'Starts when your computer connects.'
      : `Starts when ${props.author}’s computer connects.`,
    'Lucid is working on this request.': null,
    'Lucid replied below.': null,
    'Stopped. Lucid will not publish a reply.': null,
  };
  const detail = state.detail && Object.hasOwn(standardDetails, state.detail)
    ? standardDetails[state.detail]
    : state.detail;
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

  return <View testID={`lucid-status-${props.rowId}`} style={{ gap: 2 }}>
    <View style={{ flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', columnGap: 6 }}>
      {!state.reply ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 28, flexShrink: 1 }}>
        {props.run.status === 'running'
          ? <ActivityIndicator size="small" color={colors.mutedForeground} />
          : <Icon size={14} color={colors.mutedForeground} />}
        <Text style={{ color: colors.mutedForeground, fontFamily: FONTS.medium, fontSize: 13, flexShrink: 1 }}>
          {titles[props.run.status]}
        </Text>
      </View> : null}
      {state.canStop ? action(state.stopping ? 'Stopping…' : props.run.status === 'queued' ? 'Cancel' : 'Stop',
        props.run.status === 'queued' ? 'Cancel Lucid request' : 'Stop Lucid', state.onStop, state.stopping) : null}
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
