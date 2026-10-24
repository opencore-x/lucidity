import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { commentMentionQuery } from '@lucidity/shared';
import { commentsApi } from '@/api/comments';

export function useCommentMentionSuggestions(
  taskId: string | undefined,
  text: string,
) {
  const token = commentMentionQuery(text);
  const query = token?.query ?? null;
  const [settled, setSettled] = React.useState(query);
  React.useEffect(() => {
    const timer = setTimeout(() => setSettled(query), 200);
    return () => clearTimeout(timer);
  }, [query]);
  const result = useQuery({
    queryKey: ['comment-mentions', taskId, settled],
    queryFn: () => commentsApi.mentionCandidates(taskId!, settled!),
    enabled: !!taskId && query !== null && settled === query,
    staleTime: 30_000,
  });
  return {
    visible: !!taskId && query !== null,
    candidates: settled === query ? (result.data ?? []).slice(0, 5) : [],
    loading: settled !== query || result.isPending,
    error: result.isError,
    retry: () => {
      void result.refetch();
    },
  };
}

export function completeCommentMention(text: string, handle: string): string {
  const token = commentMentionQuery(text);
  return token ? `${text.slice(0, token.start)}@${handle} ` : text;
}
