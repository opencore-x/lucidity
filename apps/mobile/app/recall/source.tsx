import * as React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useInfiniteQuery } from '@tanstack/react-query';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { parseRecallLink, readRecallSource } from '@/lib/recallSources';
import { RecallSource } from '@/components/code/RecallSource';

export default function RecallSourceScreen() {
  const params = useLocalSearchParams();
  const source = parseRecallLink(params);
  const { userId } = useAuth();
  const account = useComputerStore(s => s.account);
  const computer = useComputerStore(s => s.presence?.computer?.id);
  const availability = useComputerAvailability('recall');
  const [openedAccount, setOpenedAccount] = React.useState<string | undefined>();
  // Pin the first authenticated account; later account changes must hide cached evidence.
  if (!openedAccount && account && account === userId) setOpenedAccount(account);
  const sameScope = () => {
    const current = useComputerStore.getState();
    return !!source && !!openedAccount && current.account === openedAccount && current.presence?.computer?.id === source.computer;
  };
  const canRead = !!source && !!openedAccount && openedAccount === userId && openedAccount === account && computer === source.computer && availability.canSend;
  const query = useInfiniteQuery({
    queryKey: ['recall-source', openedAccount, source], enabled: canRead, retry: false, staleTime: 0, gcTime: 0, initialPageParam: 0,
    queryFn: ({ pageParam }) => {
      const client = getSharedRoomClient();
      if (!client || !source) throw new Error('Connect your computer to read this source.');
      return readRecallSource(source, pageParam, sameScope, command => client.recall(command));
    },
    getNextPageParam: last => last.status === 'available' ? last.nextOffset : undefined,
  });
  return <>
    <Stack.Screen options={{ title: 'Source', headerLargeTitle: false, headerTransparent: false }} />
    <RecallSource pages={canRead ? query.data?.pages ?? [] : []} loading={canRead && query.isFetching}
      error={canRead ? query.error?.message : undefined}
      notice={!source ? 'This source link is incomplete. Reopen it from the answer.' : !canRead ? 'Reconnect the original account and computer to read this source.' : undefined}
      onRetry={canRead && !query.isFetching ? () => { void query.refetch(); } : undefined}
      onMore={canRead && query.hasNextPage && !query.isFetching ? () => { void query.fetchNextPage(); } : undefined} />
  </>;
}
