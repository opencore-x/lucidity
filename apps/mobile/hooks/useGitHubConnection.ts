import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery } from '@tanstack/react-query';
import { githubApi } from '@/api/github';
import { githubConnectionKey } from '@/lib/auth/githubConnection';
import { API_URL } from '@/stores/envStore';

export function useGitHubConnection() {
  const { userId, isLoaded } = useAuth();
  const query = useQuery({
    queryKey: githubConnectionKey(API_URL, userId),
    queryFn: ({ signal }) => githubApi.connection(signal),
    enabled: isLoaded && !!userId,
    staleTime: 30_000,
    retry: false,
  });
  const { refetch } = query;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active' && userId) void refetch();
    });
    return () => sub.remove();
  }, [userId, refetch]);
  return { ...query, userId, isLoaded };
}
