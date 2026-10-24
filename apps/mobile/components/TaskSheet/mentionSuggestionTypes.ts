import type { CommentMentionCandidate } from '@lucidity/shared';

export type MentionSuggestionProps = {
  candidates: CommentMentionCandidate[];
  loading: boolean;
  error: boolean;
  retry: () => void;
  onSelect: (handle: string) => void;
};
