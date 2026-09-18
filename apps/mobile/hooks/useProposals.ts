import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { proposalsApi } from '@/api/proposals';
import { invalidateTasks } from '@/hooks/taskCache';
import type { ProposalWithEvidence } from '@lucidity/shared';
import { useJournalStorage } from './useJournalStorage';
import { publishJournalTask } from '@/api/journalStorage';
import { apiClient } from '@/api/client';

const pendingKey = ['proposals', 'pending'] as const;

export function usePendingProposals() {
  const storage = useJournalStorage();
  const query = useQuery({
    queryKey: [...pendingKey, storage.identity, storage.data?.status.mode],
    enabled: !!storage.data,
    networkMode: 'always',
    queryFn: async () => {
      if (!storage.private) return proposalsApi.list('pending');
      if (!storage.data?.vault)
        throw new Error('Reconnect your private Journal to see its suggestions.');
      const local = await storage.data.vault.proposals();
      // Hosted move suggestions remain a separate feature. Their unavailability
      // must not hide private Journal suggestions while offline.
      const hosted = await proposalsApi.list('pending').catch(() => []);
      return [
        ...local.map((p) => ({ ...p, storage: 'vault' as const })),
        ...hosted.filter((p) => !p.observationId && !p.source.startsWith('extractor-')),
      ];
    },
    staleTime: 30_000,
  });
  return {
    ...query,
    data: !query.isError && (!storage.private || storage.ready) ? query.data : undefined,
  };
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
  const storage = useJournalStorage();

  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      id,
      decision,
      reason,
      payload,
      origin,
    }: {
      id: string;
      decision: 'accept' | 'reject';
      reason?: string;
      payload?: unknown;
      origin?: 'vault' | 'server';
    }) => {
      const vault = storage.data?.vault;
      if (origin === 'vault') {
        if (!storage.private || !vault)
          throw new Error('Reconnect your private Journal to review this suggestion.');
        return vault.decide(
          { id, decision, reason, payload },
          publishJournalTask,
          async (target, id) => {
            await apiClient(`/api/${target === 'project' ? 'projects' : 'tasks'}/${id}`);
          }
        );
      }
      return decision === 'accept'
        ? proposalsApi.accept(id, payload)
        : proposalsApi.reject(id, reason);
    },

    onMutate: async ({ id }) => {
      await queryClient.cancelQueries({ queryKey: pendingKey });
      const previous = queryClient.getQueriesData<ProposalWithEvidence[]>({ queryKey: pendingKey });
      queryClient.setQueriesData<ProposalWithEvidence[]>({ queryKey: pendingKey }, (old) =>
        old ? old.filter((p) => p.id !== id) : old
      );
      return { previous };
    },
    onError: (_err, _vars, context) => {
      for (const [key, value] of context?.previous ?? []) queryClient.setQueryData(key, value);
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
