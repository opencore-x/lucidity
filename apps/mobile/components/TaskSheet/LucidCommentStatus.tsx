import { Button, HStack, Image, Text, VStack } from '@expo/ui/swift-ui';
import { buttonStyle, frame, disabled, font, foregroundStyle, padding, accessibilityLabel, fixedSize, lineLimit } from '@/lib/ui/modifiers';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { useMyUserId } from '@/hooks/useMe';
import { useColorScheme } from '@/hooks/useColorScheme';
import { lucidStatusText } from '@/lib/lucidInvocationView';
import { COLORS } from '@/lib/theme';
import { useSheetStore } from '@/stores/sheetStore';
import type { Comment } from '@lucidity/shared';

export function LucidCommentStatus({ comment }: { comment: Comment }) {
  const run = comment.lucidInvocation!;
  const state = useLucidInvocation(run, comment.id);
  const mine = run.invokerId === useMyUserId();
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const author = comment.authorHandle ? `@${comment.authorHandle}` : comment.authorName || 'the author';
  const { title, detail } = lucidStatusText(run, state.detail, mine, author, !!state.link);
  const wrapping = [lineLimit(), fixedSize({ horizontal: false, vertical: true })];
  const action = (label: string, onPress: () => void, busy = false, accessibleLabel = label) => (
    <Button onPress={onPress} modifiers={[buttonStyle('borderless'), disabled(busy), accessibilityLabel(accessibleLabel)]}>
      <Text modifiers={[...wrapping, font({ size: 13, weight: 'medium' }), foregroundStyle(colors.foreground),
        frame({ minHeight: 44, alignment: 'leading' })]}>{label}</Text>
    </Button>
  );
  if (!state.visible) return null;
  return <VStack alignment="leading" spacing={2} modifiers={[
    frame({ maxWidth: Infinity, alignment: 'leading' }), padding({ top: 8 }),
  ]}>
    {!state.reply ? <HStack spacing={6}>
      <Image systemName={run.status === 'completed' ? 'checkmark' : run.status === 'stopped' ? 'stop' :
        run.status === 'queued' || run.status === 'running' ? 'clock' : 'exclamationmark.circle'}
        size={13} color={colors.mutedForeground} />
      <Text modifiers={[...wrapping, font({ size: 13, weight: 'medium' }), foregroundStyle(colors.mutedForeground),
        frame({ maxWidth: Infinity, alignment: 'leading' })]}>{title}</Text>
    </HStack> : null}
    {detail ? <Text modifiers={[...wrapping, font({ size: 13 }), foregroundStyle(colors.mutedForeground)]}>{detail}</Text> : null}
    {!state.reply && !mine ? <Text modifiers={[...wrapping, font({ size: 12 }), foregroundStyle(colors.mutedForeground)]}>Requested by {author}</Text> : null}
    {state.error ? <Text modifiers={[...wrapping, font({ size: 14 }), foregroundStyle(colors.foreground)]}>{state.error}</Text> : null}
    {state.canStop ? action(state.stopping ? 'Stopping…' : run.status === 'queued' ? 'Cancel' : 'Stop',
      state.onStop, state.stopping, run.status === 'queued' ? 'Cancel Lucid request' : 'Stop Lucid') : null}
    {state.canOpenPrivate ? action('View private reply', state.onPrivateReply) : null}
    {state.canFollowup ? action('Private follow-up', state.onFollowup) : null}
    {state.canRoute ? action('Repository and worktree', state.onRouting) : null}
    {state.link ? action(state.reply ? 'View request' : 'View reply', () => useSheetStore.setState({
      commentFocus: { taskId: comment.taskId, commentId: state.link!.id },
    }), false, state.link.label) : null}
  </VStack>;
}
