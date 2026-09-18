// Isolated synthetic fixture. Never imported by the production application.
import * as React from 'react';
import { registerRootComponent } from 'expo';
import { ActivityIndicator, Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  createNavigationContainerRef,
  useHeaderHeight,
  StackActions,
} from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import * as Font from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { VaultBrowser } from '../../components/native/vault-browser';
import { NoteDocument } from '../../components/native/note-document';
import { FONT_ASSETS } from '../../lib/fonts';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { NotesHeaderActions } from '../../components/native/notes-header-actions';
import { NoteHeaderTitle } from '../../components/native/note-header-title';
import { VaultFileDrawer } from '../../components/native/vault-file-drawer';
import { useUnsavedNoteGuard } from '../../hooks/useUnsavedNoteGuard';
import { useNoteDeletion } from '../../hooks/useNoteDeletion';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import type { VaultFile, NotesBackend } from '../../lib/notes/types';
import { NotesSearchController } from '../../lib/vault-search/notes-controller';
import { localSearchIndex } from '../../lib/vault-search/storage';
import { selectNoteSearchMatch, useNoteSearchSelection } from '../../lib/vault-search/selection';

const names = [
  'Personal/Things to remember.md',
  'Personal/Books to read.md',
  'Projects/Lucidity/Ideas.md',
  'Projects/Lucidity/Release checklist.md',
  'Projects/Website.md',
  'Travel/Japan itinerary.md',
  'Travel/Boarding pass.pdf',
  'Travel/Places to visit.md',
  'Daily/2026-09-18.md',
  'Daily/2026-09-17.md',
  'A small idea.md',
  'Reading list.md',
  'Start here.md',
  'Travel/A very long travel plan with reservations and places for a relaxed autumn holiday in Japan.md',
];
const fixture: VaultFile[] = names.map((path, index) => ({
  path,
  title: path.split('/').pop()!.replace(/\.md$/, ''),
  kind: path.endsWith('.md') ? 'note' : 'document',
  size: 1024,
  modifiedAt: 100 - index,
}));
const sample =
  '# Japan itinerary\n\nA few days in Kyoto, with enough room to get lost.\n\n## Before leaving\n\n- Check the train reservations\n- Save the boarding passes offline\n- Leave a copy of the itinerary at home\n\n## A slower morning\n\nStart in **Higashiyama**. Walk the smaller streets before the city wakes up, then find somewhere for coffee.\n\n> Leave one day unplanned.\n\n## Useful links\n\nSee [[Places to visit]] and ![[Boarding pass.pdf]].\n\n`Kyoto → Nara → Osaka`\n\n## Keep nearby\n\nKeep the train times, hotel address and a saved map together. Leave enough time for a walk before dinner.\n\nA rainy afternoon is a good excuse to find a quiet bookshop and write down the places worth returning to.\n\nReturn after sunset.\n';
type PreviewRoutes = { Notes: undefined; Document: { path: string } };
const Stack = createNativeStackNavigator<PreviewRoutes>();
const navigation = createNavigationContainerRef<PreviewRoutes>();

function initialContent(path: string) {
  return path === 'Travel/Japan itinerary.md'
    ? sample
    : '# ' + path.split('/').pop()!.replace(/\.md$/, '') + '\n\nA place to think on paper.\n';
}

function PreviewDocument({
  path,
  content,
  onSave,
}: {
  path: string;
  content: string;
  onSave(content: string): void;
}) {
  const headerHeight = useHeaderHeight();
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(content);
  const selection = useNoteSearchSelection();
  useUnsavedNoteGuard(editing && draft !== content);
  return (
    <NoteDocument
      searchMatch={selection.path === path ? selection.match : undefined}
      searchSequence={selection.sequence}
      path={path}
      body={content}
      draft={draft}
      editing={editing}
      dirty={editing && draft !== content}
      saving={false}
      onDraftChange={setDraft}
      onBeginEditing={() => setEditing(true)}
      onSave={() => {
        onSave(draft);
        setEditing(false);
      }}
      onOpenLink={() => false}
      keyboardVerticalOffset={headerHeight}
    />
  );
}

function Preview() {
  const scheme = useColorScheme().colorScheme;
  const [loaded, setLoaded] = React.useState(false);
  const [files, setFiles] = React.useState(fixture);
  const [contents, setContents] = React.useState<Record<string, string>>({});
  const snapshot = React.useRef({ files, contents });
  snapshot.current = { files, contents };
  const [searchSource] = React.useState(() => {
    const backend: NotesBackend = {
      scope: async () => 'synthetic-notes-ui',
      listFiles: async () =>
        snapshot.current.files.map((file) => ({
          ...file,
          revision: snapshot.current.contents[file.path] ?? 'initial',
        })),
      list: async () => snapshot.current.files,
      read: async (path) => {
        const content = snapshot.current.contents[path] ?? initialContent(path);
        return {
          path,
          title: path,
          content,
          body: content,
          frontmatter: {},
          modifiedAt: 1,
          revision: content,
        };
      },
      write: async () => {
        throw Error('Use the fixture save action');
      },
      edit: async () => {
        throw Error('Use the fixture editor');
      },
      remove: async () => {
        throw Error('Use the fixture delete action');
      },
      search: async () => [],
    };
    return new NotesSearchController(backend, localSearchIndex);
  });
  React.useEffect(() => {
    void searchSource.refresh();
  }, [contents, searchSource]);
  const [drawerOpen, setDrawerOpen] = React.useState(false);
  const [drawerPath, setDrawerPath] = React.useState<string>();
  const deletion = useNoteDeletion(
    (file) => {
      if (navigation.getCurrentRoute()?.name === 'Document' && drawerPath === file.path)
        navigation.goBack();
    },
    {
      storage: 'icloud',
      async read(path) {
        const content = contents[path] ?? initialContent(path);
        return {
          path,
          title: path,
          modifiedAt: 1,
          content,
          body: content,
          frontmatter: {},
          revision: content,
        };
      },
      async remove(path, expectedRevision) {
        if (expectedRevision !== (contents[path] ?? initialContent(path)))
          throw new Error('changed');
        setFiles((previous) => previous.filter((file) => file.path !== path));
      },
    }
  );
  React.useEffect(() => {
    void Font.loadAsync(FONT_ASSETS).finally(() => {
      setLoaded(true);
      void SplashScreen.hideAsync();
    });
  }, []);
  function open(file: VaultFile) {
    selectNoteSearchMatch(file);
    if (file.kind !== 'note') {
      Alert.alert('Attachment', 'Native preview is tested separately.');
      return;
    }
    if (navigation.getCurrentRoute()?.name === 'Document') {
      if (file.path !== drawerPath)
        navigation.dispatch(StackActions.replace('Document', { path: file.path }));
    } else navigation.navigate('Document', { path: file.path });
  }
  if (!loaded) return <ActivityIndicator />;
  return (
    <NavigationContainer ref={navigation} theme={NAV_THEME[scheme]}>
      <Stack.Navigator
        screenOptions={{
          ...LARGE_TITLE_SCREEN_OPTIONS,
          title: 'Notes',
          headerRight: () => (
            <NotesHeaderActions
              onOpenFiles={() => {
                setDrawerPath(undefined);
                setDrawerOpen(true);
              }}
            />
          ),
        }}>
        <Stack.Screen name="Notes">
          {() => (
            <VaultBrowser
              searchSource={searchSource}
              files={files}
              cloud
              loading={false}
              refreshing={false}
              importing={false}
              onRefresh={() => {}}
              onOpen={open}
              onImport={() => Alert.alert('Import files', 'Native import is tested separately.')}
              onExport={(file) => Alert.alert('Export a copy', file.title)}
              onDelete={(file) => void deletion.requestDelete(file)}
              opening={deletion.deletingPath}
              onCreate={async (path, title) => {
                if (files.some((file) => file.path === path))
                  throw new Error('A file with this name already exists.');
                setFiles((previous) => [
                  { path, title, kind: 'note', modifiedAt: Date.now(), size: 12 },
                  ...previous,
                ]);
              }}
            />
          )}
        </Stack.Screen>
        <Stack.Screen
          name="Document"
          options={({ route }) => ({
            headerLargeTitle: false,
            headerTransparent: false,
            headerTitle: () => <NoteHeaderTitle path={route.params.path} />,
            headerRight: () => (
              <NotesHeaderActions
                onOpenFiles={() => {
                  setDrawerPath(route.params.path);
                  setDrawerOpen(true);
                }}
              />
            ),
          })}>
          {({ route }) => (
            <PreviewDocument
              key={route.params.path}
              path={route.params.path}
              content={contents[route.params.path] ?? initialContent(route.params.path)}
              onSave={(content) =>
                setContents((previous) => ({ ...previous, [route.params.path]: content }))
              }
            />
          )}
        </Stack.Screen>
      </Stack.Navigator>
      <VaultFileDrawer
        searchSource={searchSource}
        onDelete={(file) => void deletion.requestDelete(file)}
        busy={!!deletion.deletingPath}
        open={drawerOpen}
        onClose={() => setDrawerOpen(false)}
        onOpen={open}
        currentPath={drawerPath}
        files={files}
        cloud
        loading={false}
        refreshing={false}
        onRefresh={() => {}}
      />
    </NavigationContainer>
  );
}
const queryClient = new QueryClient();
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={queryClient}>
      <Preview />
    </QueryClientProvider>
  </SafeAreaProvider>
));
