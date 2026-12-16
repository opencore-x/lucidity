import * as React from 'react';
import { Stack, useLocalSearchParams } from 'expo-router';
import { useAuth } from '@clerk/clerk-expo';
import { useQueries } from '@tanstack/react-query';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { readCodeMessage } from '@/lib/codeMessageReply';
import { parseConversationSources, readConversationSource } from '@/lib/conversationSources';
import { ConversationSources } from '@/components/code/ConversationSources';
import { useRNBarReserve } from '@/components/tabbar/chrome';

export default function ConversationSourcesScreen() {
  const params = useLocalSearchParams<{ repoId: string; workerId?: string; sources: string; computer: string; account: string; messageReply?: string }>();
  const { userId } = useAuth();
  const account = useComputerStore(s => s.account);
  const computer = useComputerStore(s => s.presence?.computer?.id);
  const isReply = params.messageReply === '1';
  const availability = useComputerAvailability('workspaces');
  const status = useComputerStore(state => state.status);
  const presence = useComputerStore(state => state.presence);
  const replyReady = status === 'open' && !!presence?.daemonConnected && !!presence.runtime?.features.includes('message-replies');
  const sources = React.useMemo(() => parseConversationSources(params.sources), [params.sources]);
  const sameAccount = !!userId && userId === account && userId === params.account;
  const canRead = sameAccount && !!computer && computer === params.computer && (isReply ? replyReady : availability.canSend);
  const valid = !!params.repoId && sources.length > 0;
  const queries = useQueries({ queries: sources.map(source => ({
    queryKey: ['conversation-source', params.account, params.computer, params.repoId, params.workerId, isReply, source],
    enabled: canRead && valid, retry: false, staleTime: 0, gcTime: 0,
    queryFn: async () => {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connect your computer to read original messages.');
      const sameConnection = () => {
        const current = useComputerStore.getState();
        return current.account === params.account && current.presence?.computer?.id === params.computer && getSharedRoomClient() === client;
      };
      const target = { repoId: params.repoId, workerId: params.workerId };
      return isReply
        ? readCodeMessage(target, { source }, sameConnection, command => client.workspaces(command))
        : readConversationSource({ ...target, source }, sameConnection, command => client.workspaces(command));
    },
  })) });
  const bottomInset = useRNBarReserve();
  return <>
    <Stack.Screen options={{ title: 'Original messages', headerLargeTitle: false, headerTransparent: false }} />
    <ConversationSources bottomInset={bottomInset}
      notice={!valid ? 'This source link is incomplete. Reopen it from the conversation.'
        : !canRead ? isReply && sameAccount && computer === params.computer && status === 'open' && presence?.daemonConnected
          ? 'Update Lucidity on your computer to open the original message.'
          : 'Reconnect the original account and computer to read these messages.' : undefined}
      messages={canRead && valid ? queries.map(q => ({ data: q.isError ? undefined : q.data,
        loading: q.isPending, error: q.error?.message })) : []}
      onRetry={canRead && valid && !queries.some(q => q.isFetching) ? () => { for (const query of queries) void query.refetch(); } : undefined} />
  </>;
}
