import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery } from '@tanstack/react-query';
import { activityRecoveryView, ConversationOverviewStateSchema } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';

export function useConversationOverview(input: { open: boolean; repoId: string | null; workerId: string | null; revision?: string }) {
  const { userId } = useAuth();
  const account = useComputerStore(s => s.account);
  const computer = useComputerStore(s => s.presence?.computer?.id);
  const availability = useComputerAvailability('workspaces');
  const sameAccount = !!userId && userId === account;
  const canRead = sameAccount && !!computer && availability.canSend;
  const retry = React.useRef(false);
  const retrying = React.useRef(false);
  const query = useQuery({
    queryKey: ['conversation-overview', userId, computer, input.repoId, input.workerId, input.revision],
    enabled: input.open && !!input.repoId && canRead,
    staleTime: 0, retry: false,
    // Read Doctor progress while it owns recovery; stop once ready or paused.
    refetchInterval: query => input.open && canRead && query.state.status !== 'error'
      ? activityRecoveryView(query.state.data).refreshAfter : false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client || !input.repoId) throw new Error('Connect your computer to read the overview.');
      const retryGeneration = retry.current;
      retry.current = false;
      const result = await client.workspaces({ action: 'overview', repoId: input.repoId,
        ...(input.workerId ? { workerId: input.workerId } : {}), retry: retryGeneration });
      if (!result.overviewState) throw new Error('Update Lucidity on your computer to use conversation overviews.');
      return ConversationOverviewStateSchema.parse(result.overviewState);
    },
  });
  const recovery = activityRecoveryView(query.data);
  return {
    data: sameAccount ? query.data : undefined,
    loading: canRead && query.isPending,
    notice: !canRead ? 'Connect your computer to update the overview.'
      : query.isError ? 'Couldn’t read the overview. Check your computer connection and Lucidity version.'
      : recovery.notice,
    retry: canRead && (query.isError || recovery.canRetry) ? () => {
      if (query.isFetching || retrying.current) return;
      retrying.current = true;
      retry.current = !query.isError;
      void query.refetch({ cancelRefetch: false }).finally(() => {
        retry.current = false;
        retrying.current = false;
      });
    } : undefined,
  };
}
