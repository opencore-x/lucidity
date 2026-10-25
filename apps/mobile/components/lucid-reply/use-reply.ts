import { useState } from 'react';
import { useLocalSearchParams } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { lucidApi } from '@/api/lucid';
import { useMyUserId } from '@/hooks/useMe';

export function usePrivateReply() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useMyUserId(), cache = useQueryClient();
  const key = ['lucid-private-reply', userId, id];
  const scope = `${userId}:${id}`;
  const query = useQuery({ queryKey: key, queryFn: () => lucidApi.get(id), enabled: !!userId && !!id });
  const data = !query.isError && query.data?.invocation.invokerId === userId ? query.data : undefined;
  const [draft, setDraft] = useState<{ scope: string; text: string } | null>(null);
  const preview = draft?.scope === scope ? draft : null;
  const share = useMutation({
    mutationFn: async () => {
      if (!data?.response || !preview) throw new Error('Reply unavailable');
      return lucidApi.share(id, preview.text);
    },
    onSuccess: (result) => {
      cache.setQueryData(key, { ...data, invocation: result.invocation });
      setDraft(null);
      const source = result.invocation.source;
      void cache.invalidateQueries({ queryKey: source.kind === 'comment' ? ['comments', source.taskId] : ['conversations'] });
    },
  });
  const destination = data?.invocation.source.kind === 'comment' ? 'task comments' : 'conversation';
  return {
    data, destination, preview, loading: query.isLoading, saving: share.isPending,
    error: query.isError ? 'This private reply is unavailable. Check your connection and access, then try again.'
      : share.isError ? 'Could not share. Your draft is kept. Check your connection and access, then try again.' : null,
    refresh: () => { void query.refetch(); },
    begin: () => { share.reset(); setDraft({ scope, text: data?.response ?? '' }); },
    edit: (text: string) => { if (!share.isPending) setDraft({ scope, text }); },
    cancel: () => { if (!share.isPending) { setDraft(null); share.reset(); } },
    share: () => share.mutate(),
    canShare: !!data?.response && !data.invocation.sharedReplyId && !!preview?.text.trim() && preview.text.trim().length <= 4000 && !share.isPending,
  };
}
