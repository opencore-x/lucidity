import { Button, Text, VStack } from '@expo/ui/swift-ui';
import { buttonStyle, frame, disabled } from '@/lib/ui/modifiers';
import { useLucidInvocation } from '@/hooks/useLucidInvocation';
import { useSheetStore } from '@/stores/sheetStore';
import type { Comment } from '@lucidity/shared';

export function LucidCommentStatus({ comment }: { comment: Comment }) {
  const state = useLucidInvocation(comment.lucidInvocation!, comment.id);
  return (
    <VStack
      alignment="leading"
      spacing={4}
      modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}
    >
      {state.detail ? (
        <Text>{`Lucid · for ${comment.authorHandle ? '@' + comment.authorHandle : comment.authorName || 'the author'}\n${state.detail}`}</Text>
      ) : null}
      {state.error ? <Text>{state.error}</Text> : null}
      {state.canStop ? (
        <Button
          onPress={state.onStop}
          modifiers={[buttonStyle('borderless'), disabled(state.stopping)]}
        >
          <Text
            modifiers={[
              frame({
                minHeight: 44,
                maxWidth: Infinity,
                alignment: 'leading',
              }),
            ]}
          >
            {state.stopping ? 'Stopping…' : 'Stop Lucid'}
          </Text>
        </Button>
      ) : null}
      {state.canFollowup ? <Button onPress={state.onFollowup} modifiers={[buttonStyle('borderless')]}><Text modifiers={[frame({ minHeight: 44, maxWidth: Infinity, alignment: 'leading' })]}>Private follow-up</Text></Button> : null}
      {state.canRoute ? (
        <Button
          onPress={state.onRouting}
          modifiers={[buttonStyle('borderless')]}
        >
          <Text
            modifiers={[
              frame({
                minHeight: 44,
                maxWidth: Infinity,
                alignment: 'leading',
              }),
            ]}
          >
            Repository and worktree
          </Text>
        </Button>
      ) : null}
      {state.link ? (
        <Button
          onPress={() =>
            useSheetStore.setState({
              commentFocus: {
                taskId: comment.taskId,
                commentId: state.link!.id,
              },
            })
          }
          modifiers={[buttonStyle('borderless')]}
        >
          <Text
            modifiers={[
              frame({
                minHeight: 44,
                maxWidth: Infinity,
                alignment: 'leading',
              }),
            ]}
          >
            {state.link.label}
          </Text>
        </Button>
      ) : null}
    </VStack>
  );
}
