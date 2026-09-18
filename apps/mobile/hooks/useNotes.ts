import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { AppState } from 'react-native';
import { notesBackend, type WriteMode } from '@/lib/notes';
import { useNoteSearchSelection } from '@/lib/vault-search/selection';

const NOTES_KEY = ['notes'] as const;

function useVaultChanges() {
  const queryClient = useQueryClient();
  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const unsubscribe = notesBackend.subscribe?.((reason) => {
      if (reason === 'account') {
        clearTimeout(timeout);
        useNoteSearchSelection.setState({ path: '', match: undefined });
        void queryClient.resetQueries({ queryKey: NOTES_KEY });
      } else {
        clearTimeout(timeout);
        timeout = setTimeout(() => {
          void queryClient.invalidateQueries({ queryKey: NOTES_KEY });
        }, 300);
      }
    });
    const foreground = AppState.addEventListener('change', (state) => {
      if (state === 'active') void queryClient.invalidateQueries({ queryKey: NOTES_KEY });
    });
    return () => {
      unsubscribe?.();
      foreground.remove();
      clearTimeout(timeout);
    };
  }, [queryClient]);
}

export function useNotes() {
  useVaultChanges();
  return useQuery({
    queryKey: NOTES_KEY,
    queryFn: () => notesBackend.list(),
    retry: false,
  });
}

export function useVaultFiles() {
  useVaultChanges();
  return useQuery({
    queryKey: ['notes', 'files'],
    queryFn: async () =>
      notesBackend.listFiles
        ? notesBackend.listFiles()
        : (await notesBackend.list({ limit: 10000 })).map((note) => ({
            ...note,
            kind: 'note' as const,
          })),
    retry: false,
  });
}

export function useImportVaultFiles() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (folder: string) => {
      if (!notesBackend.importFiles) throw new Error('File import is not available in this build.');
      return notesBackend.importFiles(folder);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: NOTES_KEY });
    },
  });
}

export function useNote(path: string) {
  useVaultChanges();
  return useQuery({
    queryKey: ['notes', path],
    queryFn: () => notesBackend.read(path),
    enabled: !!path,
    // Native opening already waits briefly for an iCloud download. Repeating
    // that wait hides an actionable offline/account error for too long.
    retry: false,
  });
}

export function useSearchNotes(query: string) {
  return useQuery({
    queryKey: ['notes', 'search', query],
    queryFn: () => notesBackend.search(query),
    enabled: query.trim().length > 0,
    retry: false,
  });
}

export function useWriteNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      content,
      mode,
      expectedRevision,
    }: {
      path: string;
      content: string;
      mode?: WriteMode;
      expectedRevision?: string;
    }) => notesBackend.write(path, content, mode, expectedRevision),
    onSettled: (_data, _err, vars) => {
      queryClient.invalidateQueries({ queryKey: NOTES_KEY });
      if (vars?.path) queryClient.invalidateQueries({ queryKey: ['notes', vars.path] });
    },
  });
}

export function useEditNote() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      path,
      oldString,
      newString,
      replaceAll,
    }: {
      path: string;
      oldString: string;
      newString: string;
      replaceAll?: boolean;
    }) => notesBackend.edit(path, oldString, newString, replaceAll),
    onSettled: (_data, _err, vars) => {
      queryClient.invalidateQueries({ queryKey: NOTES_KEY });
      if (vars?.path) queryClient.invalidateQueries({ queryKey: ['notes', vars.path] });
    },
  });
}
