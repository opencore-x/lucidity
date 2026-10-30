import * as React from 'react';
import { useAuth } from '@clerk/clerk-expo';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AiUsageSchema } from '@lucidity/shared';
import { apiClient } from '@/api/client';
import { getSharedRoomClient } from '@/lib/roomClient';
import type { UsageSection } from '@/lib/aiUsage';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { useUsageLoading } from './useUsageLoading';

function useProviderUsage(provider: 'claude' | 'codex', account: string | null | undefined, open: boolean): UsageSection | null {
  const cache = useQueryClient();
  const computer = useComputerStore(s => s.presence?.computer?.id);
  const computerAccount = useComputerStore(s => s.account);
  const auth = useComputerStore(s => s.presence?.runtime?.providers[provider].auth);
  const availability = useComputerAvailability('usage', provider);
  const sameAccount = !!account && account === computerAccount;
  const connected = sameAccount && auth === 'authenticated';
  const canRead = connected && availability.canSend;
  const key = ['ai-usage', account, computer, provider] as const;
  const query = useQuery({
    queryKey: key, enabled: open && canRead, staleTime: 30_000, retry: false,
    refetchInterval: open && canRead ? 60_000 : false,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Computer offline');
      const data = await client.readUsage(provider);
      if (data.status !== 'available') throw new Error('Usage unavailable');
      return data;
    },
  });
  React.useEffect(() => {
    // A verified sign-out invalidates the prior subscription's readings.
    if (sameAccount && auth === 'login_required') cache.removeQueries({ queryKey: ['ai-usage', account, computer, provider] });
  }, [sameAccount, auth, account, computer, provider, cache]);
  if (!sameAccount || !computer || auth === 'login_required' || (!connected && !query.data)) return null;
  const notice = availability.state === 'update' ? 'Update Lucidity on your computer' : !availability.canSend ? 'Computer offline' : query.isError ? 'Couldn’t refresh' : undefined;
  return { provider, data: query.data, loading: canRead && query.isFetching, stale: !canRead || query.isError || query.isFetching,
    notice: notice ?? (query.isFetching ? 'Refreshing' : undefined) };
}

export function useAiUsage(open: boolean) {
  const { userId } = useAuth();
  const [now, setNow] = React.useState(Date.now);
  React.useEffect(() => {
    if (!open) return;
    const update = () => setNow(Date.now());
    const first = setTimeout(update, 0);
    const timer = setInterval(update, 30_000);
    return () => { clearTimeout(first); clearInterval(timer); };
  }, [open]);
  const fast = useQuery({
    queryKey: ['ai-usage', userId, 'fast-ai'], enabled: open && !!userId, staleTime: 30_000, retry: false,
    refetchInterval: open ? 60_000 : false,
    queryFn: async ({ signal }) => {
      const controller = new AbortController();
      const abort = () => controller.abort();
      signal.addEventListener('abort', abort, { once: true });
      if (signal.aborted) abort();
      const timer = setTimeout(abort, 15_000);
      try {
        const data = AiUsageSchema.parse(await apiClient<unknown>('/api/smart-capture/usage', { signal: controller.signal }));
        if (data.provider !== 'fast-ai') throw new Error('Usage unavailable');
        return data;
      } finally { clearTimeout(timer); signal.removeEventListener('abort', abort); }
    },
  });
  const claude = useProviderUsage('claude', userId, open);
  const codex = useProviderUsage('codex', userId, open);
  const sections: UsageSection[] = [
    { provider: 'fast-ai', data: fast.data, loading: fast.isFetching,
      stale: fast.isError || fast.isFetching, notice: fast.isError ? 'Couldn’t refresh' : fast.isFetching ? 'Refreshing' : undefined },
    ...[claude, codex].filter((s): s is UsageSection => !!s),
  ];
  const loading = useUsageLoading(open, sections, userId);
  const cache = useQueryClient();
  return { sections, now, refreshing: sections.some(s => s.loading),
    loading,
    refresh: () => { void cache.invalidateQueries({ queryKey: ['ai-usage', userId] }); },
  };
}
