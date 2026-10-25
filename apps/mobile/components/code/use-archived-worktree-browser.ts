import * as React from 'react';
import { useLocalSearchParams } from 'expo-router';
import type { NativeSyntheticEvent, TextInputChangeEventData } from 'react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { searchArchivedWorktrees } from '@/lib/archivedWorktrees';
import { useArchivedWorktrees } from './use-archived-worktrees';

export function useArchivedWorktreeBrowser() {
  const { repoId } = useLocalSearchParams<{ repoId?: string }>();
  const state = useArchivedWorktrees(repoId ?? '');
  const [query, setQuery] = React.useState('');
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const searchBarOptions = React.useMemo(
    () => ({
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
    workers,
    searchBarOptions,
    summary,
    empty: query.trim() ? 'No matching worktrees.' : 'No archived worktrees.',
  };
}
