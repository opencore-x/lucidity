import { useQuery } from '@tanstack/react-query';
import { messagingSafetyApi } from '@/api/messaging-safety';

export function useMessagingSafety(userId: string | undefined) {
  return useQuery({
    queryKey: ['messaging-safety', userId],
    queryFn: () => messagingSafetyApi.state(userId!),
    enabled: !!userId,
    refetchInterval: 15_000,
  });
}
