import * as React from 'react';
import type { SearchBarCommands } from 'react-native-screens';
import { useLocalSearchParams } from 'expo-router';
import type { NativeSyntheticEvent, TextInputChangeEventData } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { searchArchivedWorktrees } from '@/lib/archivedWorktrees';
import { useWorktreesState } from '@/hooks/useWorktreesContext';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function useArchivedWorktreeBrowser() {
  const { repoId } = useLocalSearchParams<{ repoId?: string }>();
  const state = useArchivedWorktrees(repoId ?? '');
  const { forgetWorker } = useWorktreesState();
  const searchBar = React.useRef<SearchBarCommands | null>(null);
  const [query, setQuery] = React.useState('');
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const searchBarOptions = React.useMemo(
    () => ({
      ref: searchBar,
      placeholder: 'Search title or branch',
      textColor: colors.foreground,
      hintTextColor: colors.mutedForeground,
      headerIconColor: colors.foreground,
      tintColor: colors.foreground,
      placement: 'stacked' as const,
      hideWhenScrolling: false,
      onChangeText: (event: NativeSyntheticEvent<TextInputChangeEventData>) =>
        setQuery(event.nativeEvent.text),
      onCancelButtonPress: () => setQuery(''),
    }),
    [colors.foreground, colors.mutedForeground]
  );
  const workers = searchArchivedWorktrees(state.workers, query);
  const summary = query.trim()
    ? `${workers.length} of ${state.workers.length} worktrees`
    : `${workers.length} worktrees · Newest activity first`;
  return {
    ...state,
    restore: (workerId: string) => {
      searchBar.current?.blur();
      return state.restore(workerId);
    },
    remove: async (workerId: string) => {
      searchBar.current?.blur();
      if (await state.remove(workerId)) forgetWorker(workerId);
    },
    busy: !!state.restoringId || !!state.deletingId,
    workers,
    searchBarOptions,
    summary,
    empty: query.trim() ? 'No matching worktrees.' : 'No archived worktrees.',
  };
}
