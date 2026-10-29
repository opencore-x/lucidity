import * as React from 'react';
import { Stack, router } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useInfiniteQuery, useQueryClient } from '@tanstack/react-query';
import type { MemoryCommand } from '@lucidity/shared';
import { MemoryPanel } from '@/components/code/MemoryPanel';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useProjects } from '@/hooks/useProjects';
import { memoryRequest } from '@/lib/memory';
import { parseRecallLink } from '@/lib/recallSources';

export default function MemoryScreen() {
  const { userId } = useAuth(), cache = useQueryClient(), projects = useProjects();
  const account = useComputerStore(s => s.account), computer = useComputerStore(s => s.presence?.computer?.id);
  const availability = useComputerAvailability('recall');
  const [binding, setBinding] = React.useState<{ account: string; computer: string }>();
  const [projectId, setProjectId] = React.useState<string>();
  if (!binding && account && computer && account === userId) setBinding({ account, computer });
  const sameScope = () => {
    const current = useComputerStore.getState();
    return !!binding && binding.account === current.account && binding.computer === current.presence?.computer?.id;
  };
  const canRead = !!binding && userId === binding.account && account === binding.account && computer === binding.computer && availability.canSend;
  const request = (command: MemoryCommand) => {
    const client = getSharedRoomClient();
    if (!client || !canRead) throw new Error('Reconnect the original account and computer to manage memory.');
    return memoryRequest(command, sameScope, input => client.recall(input));
  };
  const query = useInfiniteQuery({ queryKey: ['memories', binding, projectId], enabled: canRead, retry: false, gcTime: 0, staleTime: 0,
    initialPageParam: 0, queryFn: ({ pageParam }) => request({ action: 'list', projectId, offset: pageParam }), getNextPageParam: page => page.nextOffset });
  const command = async (input: MemoryCommand) => {
    await request(input);
    cache.removeQueries({ queryKey: ['recall-source'] });
    cache.removeQueries({ queryKey: ['conversation-overview'] });
    await query.refetch();
  };
  return <>
    <Stack.Screen options={{ title: 'Memory', headerLargeTitle: false, headerTransparent: false }} />
    <MemoryPanel key={`${binding?.account}:${binding?.computer}:${projectId ?? 'personal'}:${canRead}`} projectId={projectId}
      projects={canRead ? projects.data : []} onScope={canRead ? setProjectId : undefined}
      memories={canRead && !query.error ? query.data?.pages.flatMap(p => p.memories) ?? [] : []}
      loading={canRead && query.isFetching} error={canRead ? query.error?.message : undefined}
      notice={!canRead ? 'Reconnect the original account and computer to manage memory.' : query.data?.pages[0]?.notice}
      onCommand={canRead ? command : undefined} onRefresh={canRead ? () => { void query.refetch(); } : undefined}
      onMore={canRead && query.hasNextPage ? () => { void query.fetchNextPage(); } : undefined}
      onSource={href => {
        const source = parseRecallLink(Object.fromEntries(new URL(href).searchParams));
        if (source && sameScope()) router.push({ pathname: '/recall/source', params: source });
      }} />
  </>;
}
