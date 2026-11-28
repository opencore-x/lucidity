import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import * as SecureStore from 'expo-secure-store';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import type { JournalVault } from '@lucidity/shared';
import { meApi } from '@/api/social';
import { journalOwner } from '@/lib/journal/owner';
import { openJournalVault } from '@/lib/journal/vault';
import NativeVault from '@/modules/icloud-vault';
import { useNoteSearchSelection } from '@/lib/vault-search/selection';

type Session = {
  status: { mode: 'private'; userId: string };
  vault: JournalVault | null;
  unavailable: string;
};
const watchers = new WeakMap<QueryClient, Map<string, { count: number; stop(): void }>>();
function observeJournal(queryClient: QueryClient, identity: string) {
  let entries = watchers.get(queryClient);
  if (!entries) {
    entries = new Map();
    watchers.set(queryClient, entries);
  }
  let entry = entries.get(identity);
  if (!entry) {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const subscription = NativeVault?.addListener('onChange', ({ reason }) => {
      clearTimeout(timer);
      if (reason === 'account') {
        queryClient.removeQueries({ queryKey: ['journal'] });
        queryClient.removeQueries({ queryKey: ['proposals'] });
        useNoteSearchSelection.setState({ path: '', match: undefined });
        void queryClient.resetQueries({ queryKey: ['journal-storage', identity] });
      } else
        timer = setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: ['journal'] });
          void queryClient.invalidateQueries({ queryKey: ['proposals'] });
          if (!queryClient.getQueryData<Session>(['journal-storage', identity])?.vault)
            void queryClient.invalidateQueries({ queryKey: ['journal-storage', identity] });
        }, 500);
    });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') {
        void queryClient.invalidateQueries({ queryKey: ['journal'] });
        void queryClient.invalidateQueries({ queryKey: ['journal-storage', identity] });
      }
    });
    entry = {
      count: 0,
      stop: () => {
        clearTimeout(timer);
        subscription?.remove();
        foreground.remove();
      },
    };
    entries.set(identity, entry);
  }
  entry.count++;
  return () => {
    if (--entry.count === 0) {
      entry.stop();
      entries.delete(identity);
    }
  };
}

const key = (identity: string) => `journal-storage-${identity}`;
export function useJournalStorage() {
  const { userId: identity } = useAuth();
  const queryClient = useQueryClient();
  const queryKey = ['journal-storage', identity] as const;
  const query = useQuery({
    queryKey,
    enabled: !!identity,
    retry: false,
    staleTime: Infinity,
    networkMode: 'always',
    queryFn: async () => {
      const owner = await journalOwner({
        read: () => SecureStore.getItemAsync(key(identity!)),
        resolve: async () => (await meApi.get()).id,
        write: (value) => SecureStore.setItemAsync(key(identity!), value),
      });
      const status = { mode: 'private' as const, userId: owner };
      let vault: JournalVault | null = null;
      let unavailable = '';
      try {
        vault =
          queryClient.getQueryData<Session>(queryKey)?.vault ?? (await openJournalVault(owner));
        await vault.refresh();
      } catch (error) {
        unavailable = error instanceof Error ? error.message : 'Journal could not open your vault.';
        vault = null;
      }
      return { status, vault, unavailable };
    },
  });
  useEffect(
    () => (identity ? observeJournal(queryClient, identity) : undefined),
    [identity, queryClient]
  );
  return {
    ...query,
    identity,
    private: true,
    ready: !!query.data?.vault,
  };
}
