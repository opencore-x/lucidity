import { Column, Text, TextButton } from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { useSheetStore } from '@/stores/sheetStore';
import type { Comment } from '@lucidity/shared';

export function LucidCommentStatus({ comment }: { comment: Comment }) {
  const state = useLucidInvocation(comment.lucidInvocation!, comment.id);
  return (
    <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 4 }}>
      {state.detail ? (
        <Text>{`Lucid · for ${comment.authorHandle ? '@' + comment.authorHandle : comment.authorName || 'the author'}\n${state.detail}`}</Text>
      ) : null}
      {state.error ? <Text>{state.error}</Text> : null}
      {state.canStop ? (
        <TextButton enabled={!state.stopping} onClick={state.onStop}>
          <Text>{state.stopping ? 'Stopping…' : 'Stop Lucid'}</Text>
        </TextButton>
      ) : null}
      {state.canFollowup ? <TextButton onClick={state.onFollowup}><Text>Private follow-up</Text></TextButton> : null}
      {state.canRoute ? (
        <TextButton onClick={state.onRouting}>
          <Text>Repository and worktree</Text>
        </TextButton>
      ) : null}
      {state.link ? (
        <TextButton
          onClick={() =>
            useSheetStore.setState({
              commentFocus: {
                taskId: comment.taskId,
                commentId: state.link!.id,
              },
            })
          }
        >
          <Text>{state.link.label}</Text>
        </TextButton>
      ) : null}
    </Column>
  );
}
