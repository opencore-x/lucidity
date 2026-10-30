import { useEffect, useMemo, useState } from 'react';
import { AppState } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import type { GitHubContributionsResponse } from '@lucidity/shared';
import { githubApi } from '@/api/github';
import { githubRefreshDue } from '@/lib/githubContributions';
import { loadGitHubContributions, saveGitHubContributions } from '@/lib/githubContributionStorage';
import { API_URL } from '@/stores/envStore';
import { githubContributionScope } from '@/lib/auth/githubConnection';
import { useGitHubConnection } from './useGitHubConnection';

export function useGitHubContributions() {
  const connection = useGitHubConnection();
  const account = connection.data?.connection;
  const scope = githubContributionScope(API_URL, connection.userId, account?.id);
  const queryKey = useMemo(() => ['githubContributions', scope] as const, [scope]);
  const client = useQueryClient();
  const [hydrated, setHydrated] = useState<string | null>(null);
  const [now, setNow] = useState(Date.now);

  useEffect(() => {
    if (!scope) return;
    let cancelled = false;
    void loadGitHubContributions(scope).then((saved) => {
      if (cancelled) return;
      if (saved && !client.getQueryData(queryKey)) client.setQueryData(queryKey, saved);
      setHydrated(scope);
    });
    return () => {
      cancelled = true;
    };
  }, [scope, client, queryKey]);

  const query = useQuery({
    queryKey,
    enabled: !!scope && hydrated === scope,
    queryFn: async ({ signal }): Promise<GitHubContributionsResponse> => {
      const cached = client.getQueryData<GitHubContributionsResponse>(queryKey);
      const refresh = client.getQueryState(queryKey)?.isInvalidated === true;
      if (!refresh && cached && !githubRefreshDue(cached, Date.now())) return cached;
      const result = await githubApi.contributions(signal, refresh);
      if (scope) await saveGitHubContributions(scope, result);
      return result;
    },
    // The persisted server retryAt is the freshness clock, including failure cooldowns.
    staleTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
  });

  const { refetch } = query;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        setNow(Date.now());
        if (scope && hydrated === scope) void refetch();
      }
    });
    return () => sub.remove();
  }, [scope, hydrated, refetch]);

  // Another device may own the short database lease. Check once when that lease expires.
  useEffect(() => {
    if (query.data?.status !== 'refreshing') return;
    const timer = setTimeout(
      () => {
        if (AppState.currentState === 'active') void refetch();
      },
      Math.max(1000, query.data.retryAt - Date.now())
    );
    return () => clearTimeout(timer);
  }, [query.data, refetch]);

  useEffect(() => {
    const timer = setInterval(() => {
      if (AppState.currentState === 'active') setNow(Date.now());
    }, 60_000);
    return () => clearInterval(timer);
  }, []);

  return {
    ...query,
    data: scope ? query.data : undefined,
    connected: !!account,
    isAccountLoaded: connection.isLoaded && connection.isSuccess,
    connectionError: connection.isError,
    refetch: () => (connection.isError ? connection.refetch() : query.refetch()),
    isPending: connection.isPending || (!!scope && query.isPending),
    isFetching: connection.isFetching || query.isFetching,
    now,
    scope,
  };
}
