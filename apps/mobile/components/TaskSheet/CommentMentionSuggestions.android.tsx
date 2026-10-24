import { Column, Text, TextButton } from '@expo/ui/jetpack-compose';
import { fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import type { MentionSuggestionProps } from './mentionSuggestionTypes';

export function CommentMentionSuggestions({
  candidates,
  loading,
  error,
  retry,
  onSelect,
}: MentionSuggestionProps) {
  return (
    <Column modifiers={[fillMaxWidth()]}>
      {error ? (
        <TextButton onClick={retry}>
          <Text>Could not load people. Retry</Text>
        </TextButton>
      ) : loading ? (
        <Text>Finding people…</Text>
      ) : candidates.length === 0 ? (
        <Text>No matching people with access to this task.</Text>
      ) : (
        candidates.map((person) => (
          <TextButton
            key={person.userId}
            onClick={() => onSelect(person.handle)}
          >
            <Text>{`${person.name} · @${person.handle}`}</Text>
          </TextButton>
        ))
      )}
    </Column>
  );
}
