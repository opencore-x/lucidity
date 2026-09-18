import { useEffect } from 'react';
import { AppState } from 'react-native';
import { useAuth } from '@clerk/clerk-expo';
import * as SecureStore from 'expo-secure-store';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { migrateJournal, type JournalStorageStatus, type JournalVault } from '@lucidity/shared';
import { journalStorageApi, removeHostedJournalOriginals } from '@/api/journalStorage';
import { openJournalVault, journalHash } from '@/lib/journal/vault';
import NativeVault from '@/modules/icloud-vault';
import { useNoteSearchSelection } from '@/lib/vault-search/selection';

type Session = { status: JournalStorageStatus; vault: JournalVault | null; unavailable: string };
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
async function remember(identity: string, status: JournalStorageStatus) {
  // Only account/routing metadata; content and search text never enter SecureStore.
  await SecureStore.setItemAsync(key(identity), JSON.stringify(status));
}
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
      const cached = await SecureStore.getItemAsync(key(identity!));
      const previous = cached ? (JSON.parse(cached) as JournalStorageStatus) : null;
      // Once private, ordinary reading/capture is fully offline and never probes
      // hosted content. A fresh installation waits for the existing vault files.
      const status = previous?.mode === 'private' ? previous : await journalStorageApi.status();
      if (status.mode !== 'server') await remember(identity!, status);
      let vault = null;
      let unavailable = '';
      if (status.mode !== 'server') {
        try {
          vault =
            queryClient.getQueryData<Session>(queryKey)?.vault ??
            (await openJournalVault(status.userId));
          await vault.refresh();
          const activation = vault.activation();
          if (
            status.mode === 'private' &&
            (activation?.id !== status.migrationId ||
              activation?.vaultDigest !== status.vaultReceipt)
          )
            throw new Error(
              'Journal files are still arriving from iCloud. Reopen Journal when the vault is available.'
            );
        } catch (error) {
          unavailable =
            error instanceof Error ? error.message : 'Journal could not open your vault.';
          vault = null;
        }
      }
      return { status, vault, unavailable };
    },
  });
  useEffect(
    () => (identity ? observeJournal(queryClient, identity) : undefined),
    [identity, queryClient]
  );
  const migrate = async (
    progress: (text: string) => void,
    beforeCutover?: (vault: JournalVault) => Promise<void>
  ) => {
    if (!identity || !query.data) throw new Error('Sign in before moving Journal.');
    const vault = await openJournalVault(query.data.status.userId);
    const status = await migrateJournal(
      journalStorageApi,
      vault,
      journalHash,
      progress,
      beforeCutover
    );
    await remember(identity, status);
    queryClient.setQueryData(queryKey, { status, vault, unavailable: '' });
    queryClient.removeQueries({ queryKey: ['journal'] });
    void queryClient.invalidateQueries({ queryKey: ['proposals'] });
    return vault;
  };
  const removeOriginals = async () => {
    if (!identity || !query.data?.vault) throw new Error('Reconnect your private Journal first.');
    const receipt = await query.data.vault.verifyMigration(true);
    const status = await removeHostedJournalOriginals(receipt);
    await remember(identity, status);
    queryClient.setQueryData(queryKey, { ...query.data, status });
  };
  return {
    ...query,
    identity,
    migrate,
    removeOriginals,
    private: query.data?.status.mode === 'private',
    ready: !!query.data?.vault && query.data.status.mode === 'private',
  };
}
