import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@clerk/clerk-expo';
import { RepositoryPendingCountSchema } from '@lucidity/shared';
import { apiClient } from '@/api/client';

/** A small badge response; never poll complete private prompts from the Code menu. */
export function useRepositoryRequestCount() {
  const { userId } = useAuth();
  return useQuery({
    queryKey: ['repository-request-count', userId], enabled: !!userId,
    queryFn: async ({ signal }) => RepositoryPendingCountSchema.parse(await apiClient('/api/agent-requests/pending', { signal })),
    refetchInterval: 30_000, refetchIntervalInBackground: false, retry: false,
  }).data?.pending ?? 0;
}
