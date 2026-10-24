import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { commentMentionQuery } from '@lucidity/shared';
import { commentsApi } from '@/api/comments';
import { lucidApi } from '@/api/lucid';
import type { LucidMentionCandidate } from '@lucidity/shared';

export function useCommentMentionSuggestions(
  taskId: string | undefined,
  text: string,
  lucidOnly = false,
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
  const identity = useQuery({ queryKey: ['lucid-identity'], queryFn: lucidApi.identity,
    enabled: lucidOnly && query !== null, staleTime: 30_000 });
  if (lucidOnly) return {
    visible: query !== null,
    candidates: identity.data?.available && query !== null && 'lucid'.startsWith(query)
      ? [{ kind: 'lucid', name: 'Lucid', handle: 'lucid' } satisfies LucidMentionCandidate] : [],
    loading: identity.isPending,
    error: identity.isError,
    retry: () => { void identity.refetch(); },
  };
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
