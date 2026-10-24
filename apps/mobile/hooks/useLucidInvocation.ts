import { useMutation, useQueryClient } from '@tanstack/react-query';
import { lucidApi } from '@/api/lucid';
import { useMyUserId } from '@/hooks/useMe';
import { lucidInvocationView } from '@/lib/lucidInvocationView';
import type { LucidInvocation } from '@lucidity/shared';

export function useLucidInvocation(run: LucidInvocation, rowId: string) {
  const client = useQueryClient();
  const view = lucidInvocationView(run, rowId, useMyUserId());
  const stop = useMutation({
    mutationFn: () => lucidApi.stop(run.id),
    onSuccess: () => {
      void client.invalidateQueries({
        queryKey:
          run.source.kind === 'comment'
            ? ['comments', run.source.taskId]
            : ['conversations', run.source.conversationId],
      });
    },
  });
  return {
    ...view,
    stopping: stop.isPending,
    onStop: () => stop.mutate(),
    error: stop.isError
      ? 'Could not stop Lucid. Check your connection and try again.'
      : null,
  };
}
