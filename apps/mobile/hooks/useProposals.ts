import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { proposalsApi } from '@/api/proposals';
import { invalidateTasks } from '@/hooks/taskCache';
import type { ProposalWithEvidence } from '@lucidity/shared';

const pendingKey = ['proposals', 'pending'] as const;

export function usePendingProposals() {
  return useQuery({
    queryKey: pendingKey,
    queryFn: () => proposalsApi.list('pending'),
    staleTime: 30_000,
  });
}

/**
 * Deciding on a proposal.
 *
 * Optimistic, unlike the correction in #371 — and for the opposite reason. Here the visible
 * consequence *is* the row leaving the list, which the client can predict exactly; there is no
 * second effect it would be guessing at. A decision that sat spinning for a round trip would
 * make working through a queue of them feel like wading.
 *
 * Rolls back on error, and always refetches: accepting creates a real task, so the caches that
 * show tasks have to hear about it too.
 */
export function useDecideProposal() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      id,
      decision,
      reason,
      payload,
    }: {
      id: string;
      decision: 'accept' | 'reject';
      reason?: string;
      payload?: unknown;
    }) =>
      decision === 'accept'
        ? proposalsApi.accept(id, payload)
        : proposalsApi.reject(id, reason),

    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: pendingKey });
      const previous = queryClient.getQueryData<ProposalWithEvidence[]>(pendingKey);
      queryClient.setQueryData<ProposalWithEvidence[]>(pendingKey, (old) =>
        old ? old.filter((p) => p.id !== id) : old,
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(pendingKey, context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: pendingKey });
      // Accepting a task proposal creates a real task; every task view is now stale.
      void invalidateTasks(queryClient);
      // And a link proposal writes onto an observation, which the journal day renders.
      queryClient.invalidateQueries({ queryKey: ['journal'] });
    },
  });
}
