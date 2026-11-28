import { useRef, useState } from 'react';
import { useQuery, useQueryClient, useMutation } from '@tanstack/react-query';
import { useAuth } from '@clerk/clerk-expo';
import { RepositoryInboxSchema, RequestImagesSchema, type RepositoryRequest, type RepositoryRequestTarget } from '@lucidity/shared';
import { apiClient } from '@/api/client';
import { useMyUserId } from './useMe';
import { useLucid } from './useLucidAsk';
import { useComputerStore } from '@/stores/computerStore';
import { getSharedRoomClient } from '@/lib/roomClient';

export interface RequestWorktree { id: string; title: string; branch: string; target: RepositoryRequestTarget }
export function useRepositoryRequests() {
  const { userId } = useAuth(), accountId = useMyUserId();
  const computerId = useComputerStore(s => s.presence?.computer?.id);
  const computerStatus = useComputerStore(s => s.status);
  const deliveryReady = useComputerStore(s => s.presence?.daemonConnected && s.presence.runtime?.features.includes('repository-requests'));
  const imageDeliveryReady = useComputerStore(s => s.presence?.runtime?.features.includes('repository-request-images'));
  const { repos, checkoutContexts } = useLucid();
  const queryClient = useQueryClient();
  const key = ['repository-requests', userId];
  const query = useQuery({ queryKey: key, queryFn: async ({ signal }) => RepositoryInboxSchema.parse(await apiClient('/api/agent-requests', { signal })),
    enabled: !!accountId, refetchInterval: 15_000, refetchIntervalInBackground: false, retry: false });
  const lock = useRef(false);
  const mutation = useMutation({ mutationFn: async ({ path = '', method = 'POST', body }: { path?: string; method?: string; body?: unknown }) => {
    if (lock.current) throw Error('Wait for the current request to finish.');
    lock.current = true;
    try { await apiClient(`/api/agent-requests${path}`, { method, headers: { 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) }); }
    finally { lock.current = false; }
    await queryClient.invalidateQueries({ queryKey: key });
    await queryClient.invalidateQueries({ queryKey: ['repository-request-count', userId] });
  } });
  const [targets, setTargets] = useState<RequestWorktree[]>([]);
  const [targetError, setTargetError] = useState(''), [loadingTargets, setLoadingTargets] = useState(false);
  const lookup = useRef(0);
  const loadTargets = async (row: RepositoryRequest) => {
    const generation = ++lookup.current; setTargets([]); setTargetError(''); setLoadingTargets(true);
    try {
      const client = getSharedRoomClient();
      if (!client || !deliveryReady || computerStatus !== 'open' || row.computerId !== computerId) throw Error('Connect and update Lucidity on this repository’s computer to choose a worktree.');
      const snapshot = await client.workspaces({ action: 'list', repoId: row.repoId });
      const current = useComputerStore.getState();
      if (generation !== lookup.current || current.presence?.computer?.id !== computerId || current.status !== 'open') return;
      const available: RequestWorktree[] = snapshot.workers.filter(w => w.repoId === row.repoId && w.state === 'ready' && !w.setup && w.branch).map(w => ({ id: w.workerId,
        title: w.shortName ? `${w.shortName} · ${w.title}` : w.title, branch: w.branch!,
        target: { workerId: w.workerId, mode: 'worktree', conversationRevision: '0', expectedBranch: w.branch! } }));
      const repo = repos.find(r => r.id === row.repoId), context = checkoutContexts[row.repoId];
      if (repo?.allowInPlace && repo.branch && context?.revision) available.push({ id: 'main', title: 'Main checkout', branch: repo.branch,
        target: { mode: 'in-place', conversationRevision: context.revision, expectedBranch: repo.branch } });
      setTargets(available);
    } catch (cause) { if (generation === lookup.current) setTargetError(cause instanceof Error ? cause.message : 'Could not load worktrees.'); }
    finally { if (generation === lookup.current) setLoadingTargets(false); }
  };
  return { ...query, accountId, computerId, imageDeliveryReady, deliveryReady: !!deliveryReady && computerStatus === 'open', repos, busy: mutation.isPending, mutationError: mutation.error?.message,
    act: mutation.mutateAsync, clearMutationError: mutation.reset, targets, targetError, loadingTargets, loadTargets };
}

export function useRepositoryRequestImages(row: RepositoryRequest) {
  const { userId } = useAuth();
  return useQuery({ queryKey: ['repository-request-images', userId, row.id, row.digest],
    queryFn: async ({ signal }) => {
      const images = RequestImagesSchema.parse(await apiClient(`/api/agent-requests/${row.id}/images`, { signal }));
      if (images.length !== row.images?.length) throw Error('Some screenshots are missing. Try again before approving.');
      return images;
    }, enabled: !!userId && !!row.images?.length, retry: false, gcTime: 0 });
}
