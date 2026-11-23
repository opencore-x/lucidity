import * as React from 'react';
import { View, ActivityIndicator, Pressable, Text, Alert } from 'react-native';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Stack, useLocalSearchParams, useRouter, type Href } from 'expo-router';
import { useNote, useWriteNote, useVaultFiles } from '@/hooks/useNotes';
import { notesBackend, type VaultFile } from '@/lib/notes';
import { resolveVaultLink } from '@/lib/notes/vault-browser';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { NoteDocument } from '@/components/native/note-document';
import { NotesHeaderActions } from '@/components/native/notes-header-actions';
import { NoteHeaderTitle } from '@/components/native/note-header-title';
import { VaultFileDrawer } from '@/components/native/vault-file-drawer';
import { useUnsavedNoteGuard } from '@/hooks/useUnsavedNoteGuard';
import { useNoteDeletion } from '@/hooks/useNoteDeletion';
import { usePullToRefresh } from '@/hooks/usePullToRefresh';
import { notesSearch } from '@/lib/vault-search/notes';
import { selectNoteSearchMatch, useNoteSearchSelection } from '@/lib/vault-search/selection';

const ACCENT = '#0A84FF';

export default function NoteScreen() {
  const { id, edit } = useLocalSearchParams<{ id: string; edit?: string }>();
  const path = id ?? '';
  const searchSelection = useNoteSearchSelection();
  const { data: note, isLoading, error, refetch } = useNote(path);
  const writeNote = useWriteNote();
  const headerHeight = useHeaderHeight();
  const router = useRouter();
  const vault = useVaultFiles();
  const drawerRefresh = usePullToRefresh(vault.refetch);
  const [openingAttachment, setOpeningAttachment] = React.useState(false);
  const [drawerOpen, setDrawerOpen] = React.useState(false);

  const { colorScheme } = useColorScheme();
  const colors = useThemeColors();
  const dark = colorScheme === 'dark';
  const textColor = dark ? '#E5E5E7' : '#1C1C1E';

  const [editing, setEditing] = React.useState(edit === '1');
  const [draft, setDraft] = React.useState('');
  const initialized = React.useRef(false);
  const revision = React.useRef<string | undefined>(undefined);
  const original = React.useRef('');
  const deletion = useNoteDeletion((file) => {
    if (file.path === path) router.back();
  });

  function deleteFile(file: VaultFile) {
    if (file.path === path && editing && draft !== original.current) {
      Alert.alert(
        'This note has unsaved changes',
        'Save your changes or leave the editor and discard them before deleting this note.'
      );
      return;
    }
    void deletion.requestDelete(file);
  }

  React.useEffect(() => {
    initialized.current = false;
    revision.current = undefined;
    original.current = '';
    setDraft('');
    setEditing(edit === '1');
  }, [path, edit]);

  // Seed the draft once, when the note first loads (works for new notes opened
  // straight into edit mode); after that the draft is user-owned.
  React.useEffect(() => {
    if (note && (!initialized.current || !editing)) {
      setDraft(note.content);
      original.current = note.content;
      revision.current = note.revision;
      initialized.current = true;
    }
  }, [note?.content, note?.revision, editing, path]);

  const openLink = React.useCallback(
    (href: string) => {
      if (/^(https?:|mailto:|tel:)/i.test(href)) return true;
      const target = resolveVaultLink(path, href, vault.data ?? []);
      if (!target) {
        Alert.alert(
          'Link not found',
          'This link is missing, ambiguous, or outside your vault. You can find the file from the vault browser.'
        );
      } else if (target.toLowerCase().endsWith('.md')) {
        if (target !== path)
          router.push({ pathname: '/note/[id]', params: { id: target } } as Href);
      } else if (notesBackend.presentDocument && !openingAttachment) {
        setOpeningAttachment(true);
        void notesBackend
          .presentDocument(target, 'preview')
          .catch((failure) => {
            Alert.alert(
              'Could not open attachment',
              failure instanceof Error ? failure.message : 'Please try again.'
            );
          })
          .finally(() => setOpeningAttachment(false));
      }
      return false;
    },
    [path, vault.data, router, openingAttachment]
  );

  useUnsavedNoteGuard(editing && initialized.current && draft !== original.current);

  function openFile(file: VaultFile) {
    selectNoteSearchMatch(file);
    if (file.kind === 'note') {
      if (file.path !== path)
        router.replace({ pathname: '/note/[id]', params: { id: file.path } } as Href);
    } else if (notesBackend.presentDocument && !openingAttachment) {
      setOpeningAttachment(true);
      void notesBackend
        .presentDocument(file.path, 'preview')
        .catch((failure) => {
          Alert.alert(
            'Could not open attachment',
            failure instanceof Error ? failure.message : 'Please try again.'
          );
        })
        .finally(() => setOpeningAttachment(false));
    }
  }

  const saveCopy = React.useCallback(async () => {
    const copyPath = path.replace(/\.md$/i, '') + ` (copy ${Date.now()}).md`;
    try {
      await writeNote.mutateAsync({ path: copyPath, content: draft, mode: 'create' });
      setEditing(false);
      Alert.alert('Saved a copy', 'Both versions are available in Notes.');
    } catch (failure) {
      Alert.alert(
        'Could not save copy',
        failure instanceof Error ? failure.message : 'Please try again. Your draft is still here.'
      );
    }
  }, [writeNote, path, draft]);

  const save = React.useCallback(async () => {
    try {
      await writeNote.mutateAsync({
        path,
        content: draft,
        mode: 'overwrite',
        expectedRevision: revision.current,
      });
      setEditing(false);
    } catch (failure) {
      const code = (failure as { code?: string })?.code;
      const canKeepBoth =
        code === 'ERR_VAULT_CHANGED' ||
        code === 'ERR_VAULT_CONFLICT' ||
        code === 'ERR_VAULT_MISSING';
      Alert.alert(
        'Could not save note',
        failure instanceof Error ? failure.message : 'Please try again. Your draft is still here.',
        [
          { text: 'Keep editing', style: 'cancel' },
          ...(canKeepBoth ? [{ text: 'Save a copy', onPress: () => void saveCopy() }] : []),
        ]
      );
    }
  }, [writeNote, path, draft, saveCopy]);

  return (
    <>
      <Stack.Screen
        options={{
          title: (path.split('/').pop() || 'Untitled').replace(/\.md$/i, ''),
          headerTitle: () => <NoteHeaderTitle path={path} />,
          headerLargeTitle: false,
          headerTransparent: false,
          headerBackButtonDisplayMode: 'minimal',
          headerRight: () => <NotesHeaderActions onOpenFiles={() => setDrawerOpen(true)} />,
        }}
      />
      <View style={[layout.flex1, { backgroundColor: colors.background }]}>
        {error && (!editing || !initialized.current) ? (
          <View style={[layout.center, { padding: 24, gap: 16 }]}>
            <Text selectable style={{ color: textColor, textAlign: 'center' }}>
              {error.message}
            </Text>
            <Pressable accessibilityRole="button" onPress={() => void refetch()} hitSlop={12}>
              <Text style={{ color: ACCENT }}>Try again</Text>
            </Pressable>
          </View>
        ) : isLoading ? (
          <View style={layout.center}>
            <ActivityIndicator size="large" />
          </View>
        ) : note || (editing && initialized.current) ? (
          <NoteDocument
            searchMatch={searchSelection.path === path ? searchSelection.match : undefined}
            searchSequence={searchSelection.sequence}
            key={path}
            path={path}
            body={note?.body ?? ''}
            draft={draft}
            editing={editing}
            dirty={editing && draft !== original.current}
            saving={writeNote.isPending}
            openingAttachment={openingAttachment}
            keyboardVerticalOffset={headerHeight}
            onDraftChange={setDraft}
            onBeginEditing={() => setEditing(true)}
            onSave={() => void save()}
            onOpenLink={openLink}
          />
        ) : null}
      </View>
      <VaultFileDrawer
        searchSource={notesSearch}
        onDelete={deleteFile}
        busy={!!deletion.deletingPath || writeNote.isPending}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpen={openFile}
        currentPath={path}
        files={vault.data ?? []}
        cloud={notesBackend.storage === 'icloud'}
        loading={vault.isLoading}
        error={vault.error?.message}
        refreshing={drawerRefresh.refreshing}
        onRefresh={drawerRefresh.onRefresh}
      />
    </>
  );
}
