import { useQuery } from '@tanstack/react-query';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';

export function useAgentModels(provider: 'claude' | 'codex', enabled = true, context?: import('@lucidity/shared').AgentCommandContext, sessionId?: string) {
  const availability = useComputerAvailability('models', provider);
  const account = useComputerStore((s) => s.account);
  const computerId = useComputerStore((s) => s.presence?.computer?.id);
  const canDiscover = enabled && availability.canSend;
  const query = useQuery({
    queryKey: ['agent-models', account, computerId, provider, context, sessionId],
    enabled: canDiscover,
    staleTime: 60_000,
    retry: false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connect to Lucid to load models.');
      const models = await client.listModels(provider, context, sessionId);
      if (!models.length) throw new Error('No models are available for this account.');
      return models;
    },
  });
  return {
    models: query.data ?? [],
    error: query.error?.message,
    loading: canDiscover && query.isPending,
    refreshing: canDiscover && query.isFetching,
    availability,
    refresh: () => {
      if (canDiscover) void query.refetch();
    },
  };
}
