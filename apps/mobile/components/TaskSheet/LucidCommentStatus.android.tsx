import { Column, Row, Text, TextButton } from '@expo/ui/jetpack-compose';
import { fillMaxWidth, padding } from '@expo/ui/jetpack-compose/modifiers';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { useMyUserId } from '@/hooks/useMe';
import { useColorScheme } from '@/hooks/useColorScheme';
import { lucidStatusText } from '@/lib/lucidInvocationView';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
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
  const style = { fontFamily: FONTS.regular, fontSize: 13 };
  if (!state.visible) return null;
  return <Column modifiers={[fillMaxWidth(), padding(0, 8, 0, 0)]} verticalArrangement={{ spacedBy: 2 }}>
    {!state.reply ? <Text color={colors.mutedForeground} style={{ ...style, fontFamily: FONTS.medium }}>{title}</Text> : null}
    {detail ? <Text color={colors.mutedForeground} style={style}>{detail}</Text> : null}
    {!state.reply && !mine ? <Text color={colors.mutedForeground} style={{ ...style, fontSize: 12 }}>Requested by {author}</Text> : null}
    {state.error ? <Text color={colors.foreground} style={style}>{state.error}</Text> : null}
    {state.canStop ? <TextButton enabled={!state.stopping} onClick={state.onStop}>
      <Text color={colors.foreground} style={style}>{state.stopping ? 'Stopping…' : run.status === 'queued' ? 'Cancel Lucid request' : 'Stop Lucid'}</Text>
    </TextButton> : null}
    {state.canOpenPrivate ? <TextButton onClick={state.onPrivateReply}><Text color={colors.foreground} style={style}>View private reply</Text></TextButton> : null}
    {state.canFollowup ? <TextButton onClick={state.onFollowup}><Text color={colors.foreground} style={style}>Private follow-up</Text></TextButton> : null}
    {state.canRoute ? <TextButton onClick={state.onRouting}><Text color={colors.foreground} style={style}>Repository and worktree</Text></TextButton> : null}
    {state.link ? <Row><TextButton onClick={() => useSheetStore.setState({
      commentFocus: { taskId: comment.taskId, commentId: state.link!.id },
    })}><Text color={colors.foreground} style={style}>{state.link.label}</Text></TextButton></Row> : null}
  </Column>;
}
