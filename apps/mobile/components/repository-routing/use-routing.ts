import { useRef, useState } from 'react';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import type { RepositoryRun } from '@lucidity/shared';
import {
  repositoryRoutingApi as api,
  type RepositoryAssociation,
} from '@/api/repositoryRouting';
import { lucidApi } from '@/api/lucid';
import { useMyUserId } from '@/hooks/useMe';
import { useLucid } from '@/hooks/useLucidAsk';
import { useComputerStore } from '@/stores/computerStore';

export function useRepositoryRouting() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = useMyUserId(),
    router = useRouter(),
    cache = useQueryClient();
  const { openRepo } = useLucid();
  const presence = useComputerStore((state) => state.presence);
  const [saving, setSaving] = useState(false),
    [error, setError] = useState<string | null>(null);
  const busy = useRef(false);
  const command = useRef<{ key: string; id: string } | null>(null);
  const query = useQuery({
    queryKey: ['repository-routing', userId, id],
    queryFn: () => api.get(id),
    enabled: !!userId && !!id,
    refetchInterval: 3000,
  });
  const consent = useQuery({
    queryKey: ['repository-routing-consent', userId],
    queryFn: api.consent,
    enabled: !!userId,
  });
  const data = query.isError ? undefined : query.data;
  const routing = data?.routing;
  const latestRun = routing?.runs.at(-1);
  const currentRepository = routing?.candidates.find(
    (repo) => repo.id === latestRun?.repositoryId,
  );
  const active =
    !!data && ['queued', 'running'].includes(data.invocation.status);
  const perform = async (action: () => Promise<unknown>) => {
    if (busy.current) return;
    busy.current = true;
    setSaving(true);
    setError(null);
    try {
      await action();
      await Promise.all([query.refetch(), consent.refetch()]);
      await cache.invalidateQueries({ queryKey: ['comments'] });
      await cache.invalidateQueries({ queryKey: ['conversations'] });
    } catch {
      setError(
        'Could not save this change. Check your connection, refresh and try again. Your work is preserved.',
      );
    } finally {
      busy.current = false;
      setSaving(false);
    }
  };
  const change = (repositoryId?: string) => {
    if (!routing) return;
    const key = `${id}:${routing.revision}:${repositoryId ?? ''}`;
    if (command.current?.key !== key) command.current = { key, id: uuidv7() };
    return api.change(id, {
      commandId: command.current.id,
      revision: routing.revision,
      repositoryId,
      reason: repositoryId
        ? 'The invoking user selected this repository.'
        : 'The invoking user requested repository selection again.',
    });
  };
  return {
    data,
    routing,
    learning: data?.learning,
    currentRepository,
    consent: consent.data,
    saving,
    active,
    loading: query.isPending,
    error:
      error ??
      (query.isError
        ? 'Request unavailable. Check your connection and source access.'
        : null),
    connected:
      !!presence?.daemonConnected &&
      (!routing || presence.computer?.id === routing.computerId),
    refresh: () => void perform(async () => {}),
    choose: (repo?: string) => void perform(async () => change(repo)),
    allow: () =>
      void perform(async () => {
        await api.setConsent(true);
        if (routing?.state === 'needs_consent') await change();
      }),
    revoke: () => void perform(() => api.setConsent(false)),
    stop: () => void perform(() => lucidApi.stop(id)),
    link: (scope: string) =>
      void perform(async () => {
        if (!routing || !currentRepository) return;
        await api.association(id, {
          revision: routing.revision,
          scope,
          kind: 'link',
          repositoryId: currentRepository.id,
        });
      }),
    forget: (association: RepositoryAssociation) =>
      void perform(async () => {
        if (!routing) return;
        await api.association(id, {
          scope: association.scope,
          kind: association.kind,
          repositoryId: association.repositoryId,
          revision: routing.revision,
          remove: true,
        });
      }),
    open: (run: RepositoryRun) => {
      const computer = useComputerStore.getState();
      if (
        computer.account !== userId ||
        computer.presence?.computer?.id !== routing?.computerId
      ) {
        setError('Reconnect the computer that owns this worktree to open it.');
        return;
      }
      openRepo(run.repositoryId);
      router.navigate({
        pathname: '/(tabs)/(code)',
        params: { worker: run.workerId },
      });
    },
  };
}
