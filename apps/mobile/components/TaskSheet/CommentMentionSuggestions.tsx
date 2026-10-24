import { Button, Text, VStack } from '@expo/ui/swift-ui';
import {
  buttonStyle,
  frame,
  font,
  foregroundStyle,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import type { MentionSuggestionProps } from './mentionSuggestionTypes';

export function CommentMentionSuggestions({
  candidates,
  loading,
  error,
  retry,
  onSelect,
}: MentionSuggestionProps) {
  return (
    <VStack
      alignment="leading"
      spacing={2}
      modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}
    >
      {error ? (
        <Button label="Could not load people. Retry" onPress={retry} />
      ) : loading ? (
        <Text modifiers={[font({ size: 13 }), foregroundStyle('#8E8E93')]}>
          Finding people…
        </Text>
      ) : candidates.length === 0 ? (
        <Text modifiers={[font({ size: 13 }), foregroundStyle('#8E8E93')]}>
          No matching people with access to this task.
        </Text>
      ) : (
        candidates.map((person) => (
          <Button
            key={person.userId}
            onPress={() => onSelect(person.handle)}
            modifiers={[buttonStyle('borderless')]}
          >
            <Text
              modifiers={[
                frame({
                  minHeight: 44,
                  maxWidth: Infinity,
                  alignment: 'leading',
                }),
                contentShape(shapes.rectangle()),
              ]}
            >
              {`${person.name} · @${person.handle}`}
            </Text>
          </Button>
        ))
      )}
    </VStack>
  );
}
