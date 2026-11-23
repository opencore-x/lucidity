import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter, useLocalSearchParams, type Href } from 'expo-router';
import { NotesHeaderActions } from '@/components/native/notes-header-actions';
import { VaultFileDrawer } from '@/components/native/vault-file-drawer';
import { useChromeInsets } from '@/components/tabbar/chrome';
import { VaultBrowser } from '@/components/native/vault-browser';
import { useVaultFiles, useImportVaultFiles, useWriteNote } from '@/hooks/useNotes';
import { notesBackend, type VaultFile } from '@/lib/notes';
import { useNoteDeletion } from '@/hooks/useNoteDeletion';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { notesSearch } from '@/lib/vault-search/notes';
import { selectNoteSearchMatch } from '@/lib/vault-search/selection';

export default function NotesScreen() {
  const router = useRouter();
  const { file } = useLocalSearchParams<{ file?: string }>();
  const files = useVaultFiles();
  const browserRefresh = usePullToRefresh(files.refetch);
  const drawerRefresh = usePullToRefresh(files.refetch);
  const importer = useImportVaultFiles();
  const writer = useWriteNote();
  const deletion = useNoteDeletion();
  const [opening, setOpening] = React.useState<string>();
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const chrome = useChromeInsets();

  async function present(file: VaultFile, action: 'preview' | 'export') {
    if (!notesBackend.presentDocument) return;
    setOpening(file.path);
    try {
      await notesBackend.presentDocument(file.path, action);
    } catch (error) {
      Alert.alert(
        action === 'preview' ? 'Could not open file' : 'Could not export file',
        error instanceof Error ? error.message : 'Please try again.',
        [
          { text: 'OK', style: 'cancel' },
          ...(action === 'preview'
            ? [
                {
                  text: 'Export a copy',
                  onPress: () => {
                    void present(file, 'export');
                  },
                },
              ]
            : []),
        ]
      );
    } finally {
      setOpening(undefined);
    }
  }

  function open(file: VaultFile) {
    selectNoteSearchMatch(file);
    if (file.kind === 'note')
      router.push({ pathname: '/note/[id]', params: { id: file.path } } as Href);
    else void present(file, 'preview');
  }

  async function importFiles(folder: string) {
    try {
      const results = await importer.mutateAsync(folder);
      const errors = results.filter((result) => result.error);
      if (errors.length) {
        const saved = results.filter((result) => result.file).length;
        Alert.alert(
          saved ? saved + ' files imported' : 'Could not import files',
          errors.length + ' files could not be imported. ' + errors[0].error
        );
      }
    } catch (error) {
      Alert.alert(
        'Could not import files',
        error instanceof Error ? error.message : 'Please try again.'
      );
    }
  }

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Notes',
          headerRight: () => <NotesHeaderActions onOpenFiles={() => setDrawerOpen(true)} />,
        }}
      />
      <VaultBrowser
        key={typeof file === 'string' ? file : 'all'}
        focusPath={typeof file === 'string' ? file : undefined}
        searchSource={notesSearch}
        files={files.data ?? []}
        cloud={notesBackend.storage === 'icloud'}
        loading={files.isLoading}
        error={files.error?.message}
        refreshing={browserRefresh.refreshing}
        importing={importer.isPending}
        opening={opening ?? deletion.deletingPath}
        onDelete={(file) => void deletion.requestDelete(file)}
        bottomInset={chrome.bottom}
        onRefresh={browserRefresh.onRefresh}
        onOpen={open}
        onCreate={async (path, title) => {
          await writer.mutateAsync({ path, content: '# ' + title + '\n\n', mode: 'create' });
          router.push({ pathname: '/note/[id]', params: { id: path, edit: '1' } } as Href);
        }}
        onImport={
          notesBackend.importFiles
            ? (folder) => {
                void importFiles(folder);
              }
            : undefined
        }
        onExport={
          notesBackend.presentDocument
            ? (file) => {
                void present(file, 'export');
              }
            : undefined
        }
      />
      <VaultFileDrawer
        searchSource={notesSearch}
        onDelete={(file) => void deletion.requestDelete(file)}
        busy={!!deletion.deletingPath}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpen={open}
        files={files.data ?? []}
        cloud={notesBackend.storage === 'icloud'}
        loading={files.isLoading}
        error={files.error?.message}
        refreshing={drawerRefresh.refreshing}
        onRefresh={drawerRefresh.onRefresh}
      />
    </>
  );
}
