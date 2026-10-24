import { useQuery } from '@tanstack/react-query';
import { useRouter, type Href } from 'expo-router';
import { followupsApi } from '@/api/followups';
import { useMyUserId } from '@/hooks/useMe';
export function useFollowups() {
  const userId = useMyUserId(),
    router = useRouter();
  const query = useQuery({
    queryKey: ['followups', userId],
    queryFn: followupsApi.list,
    enabled: !!userId,
  });
  return {
    ...query,
    rows: query.isError
      ? []
      : (query.data ?? []).filter((row) => row.invokerId === userId),
    open: (id: string) =>
      router.push({ pathname: '/followups/[id]', params: { id } } as Href),
  };
}
