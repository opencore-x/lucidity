import { useQuery } from '@tanstack/react-query';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';

export function useAgentCommands(
  provider: 'claude' | 'codex',
  enabled: boolean,
  context?: import('@lucidity/shared').AgentCommandContext
) {
  const availability = useComputerAvailability('commands', provider);
  const account = useComputerStore((s) => s.account);
  const computerId = useComputerStore((s) => s.presence?.computer?.id);
  const query = useQuery({
    queryKey: ['agent-commands', account, computerId, provider, context],
    enabled: enabled && availability.canSend,
    staleTime: 30_000,
    retry: false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connect to Lucid to load commands.');
      return client.listCommands(provider, context);
    },
  });
  return {
    commands: enabled && availability.canSend ? (query.data ?? []) : [],
    loading: enabled && availability.canSend && query.isPending,
    error: !availability.canSend ? availability.detail : query.error?.message,
    refresh: () => {
      void query.refetch();
    },
  };
}
