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
          <Text>Could not load mentions. Retry</Text>
        </TextButton>
      ) : loading ? (
        <Text>Finding mentions…</Text>
      ) : candidates.length === 0 ? (
        <Text>No matching mentions available here.</Text>
      ) : (
        candidates.map((person) => (
          <TextButton
            key={'userId' in person ? person.userId : 'lucid'}
            onClick={() => onSelect(person.handle)}
          >
            <Text>{`${person.name}${'kind' in person ? ' · assistant' : ''} · @${person.handle}`}</Text>
          </TextButton>
        ))
      )}
    </Column>
  );
}
