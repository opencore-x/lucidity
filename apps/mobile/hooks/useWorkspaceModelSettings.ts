import {
  useIsMutating,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import { Alert } from 'react-native';
import type {
  AgentCommandContext,
  ComputerProvider,
  WorkspaceModelPreferences,
} from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import {
  loadWorkspaceModels,
  saveWorkspaceModels,
  workspaceModelKey,
} from '@/lib/workspaceModelSettings';
import {
  useComputerAvailability,
  useComputerStore,
} from '@/stores/computerStore';

export function useWorkspaceModelSettings(
  context?: AgentCommandContext,
  provider: ComputerProvider = 'claude',
  enabled = true,
) {
  const account = useComputerStore((s) => s.account);
  const computerId = useComputerStore((s) => s.presence?.computer?.id);
  const availability = useComputerAvailability('workspace-models');
  const queryClient = useQueryClient();
  const key = workspaceModelKey(account, computerId, context, provider);
  const query = useQuery({
    queryKey: key,
    enabled: !!context && enabled && availability.canSend,
    retry: false,
    queryFn: () => {
      const client = getSharedRoomClient();
      if (!client || !context)
        throw new Error(
          'Connect your computer to load conversation model settings.',
        );
      return loadWorkspaceModels(client, context, provider);
    },
  });
  const mutation = useMutation({
    mutationKey: key,
    mutationFn: (input: Parameters<typeof saveWorkspaceModels>) =>
      saveWorkspaceModels(...input),
    onError: (error) =>
      Alert.alert("Couldn't update model settings", error.message),
  });
  const saving = useIsMutating({ mutationKey: key, exact: true }) > 0;
  return {
    preferences: query.data,
    ready: query.isSuccess,
    error: query.error?.message,
    saving,
    availability,
    refresh: () => {
      if (context && availability.canSend) void query.refetch();
    },
    save: (preferences: WorkspaceModelPreferences) => {
      const client = getSharedRoomClient();
      if (
        !context ||
        !client ||
        !availability.canSend ||
        !query.isSuccess ||
        queryClient.isMutating({ mutationKey: key, exact: true })
      )
        return;
      mutation.mutate([queryClient, key, client, context, preferences]);
    },
  };
}
