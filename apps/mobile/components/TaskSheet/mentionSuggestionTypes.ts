import type { CommentMentionCandidate, LucidMentionCandidate } from '@lucidity/shared';

export type MentionSuggestionProps = {
  candidates: (CommentMentionCandidate | LucidMentionCandidate)[];
  loading: boolean;
  error: boolean;
  retry: () => void;
  onSelect: (handle: string) => void;
};
