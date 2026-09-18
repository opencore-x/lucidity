// Isolated synthetic fixture. Never imported by the production application.
import * as React from 'react';
import { registerRootComponent } from 'expo';
import { ActivityIndicator, Alert } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import {
  NavigationContainer,
  createNavigationContainerRef,
  useHeaderHeight,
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
import { UserMenu } from '../../components/user-menu';
import type { VaultFile } from '../../lib/notes/types';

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
];
const fixture: VaultFile[] = names.map((path, index) => ({
  path,
  title: path.split('/').pop()!.replace(/\.md$/, ''),
  kind: path.endsWith('.md') ? 'note' : 'document',
  size: 1024,
  modifiedAt: 100 - index,
}));
const sample =
  '# Japan itinerary\n\nA few days in Kyoto, with enough room to get lost.\n\n## Before leaving\n\n- Check the train reservations\n- Save the boarding passes offline\n- Leave a copy of the itinerary at home\n\n## A slower morning\n\nStart in **Higashiyama**. Walk the smaller streets before the city wakes up, then find somewhere for coffee.\n\n> Leave one day unplanned.\n\n## Useful links\n\nSee [[Places to visit]] and ![[Boarding pass.pdf]].\n\n`Kyoto → Nara → Osaka`\n';
type PreviewRoutes = { Notes: undefined; Document: undefined };
const Stack = createNativeStackNavigator<PreviewRoutes>();
const navigation = createNavigationContainerRef<PreviewRoutes>();

function PreviewDocument(props: React.ComponentProps<typeof NoteDocument>) {
  const headerHeight = useHeaderHeight();
  return <NoteDocument {...props} keyboardVerticalOffset={headerHeight} />;
}

function Preview() {
  const scheme = useColorScheme().colorScheme;
  const [loaded, setLoaded] = React.useState(false);
  const [files, setFiles] = React.useState(fixture);
  const [opened, setOpened] = React.useState<VaultFile | null>(null);
  const [editing, setEditing] = React.useState(false);
  const [draft, setDraft] = React.useState(sample);
  const [body, setBody] = React.useState(sample);
  React.useEffect(() => {
    void Font.loadAsync(FONT_ASSETS).finally(() => {
      setLoaded(true);
      void SplashScreen.hideAsync();
    });
  }, []);
  function open(file: VaultFile) {
    if (file.kind !== 'note') {
      Alert.alert('Attachment', 'Native preview is tested separately.');
      return;
    }
    const text =
      file.title === 'Japan itinerary'
        ? sample
        : '# ' + file.title + '\n\nA place to think on paper.\n';
    setDraft(text);
    setBody(text);
    setEditing(false);
    setOpened(file);
    navigation.navigate('Document');
  }
  if (!loaded) return <ActivityIndicator />;
  return (
    <NavigationContainer ref={navigation} theme={NAV_THEME[scheme]}>
      <Stack.Navigator
        screenOptions={{
          ...LARGE_TITLE_SCREEN_OPTIONS,
          title: 'Notes',
          headerRight: () => <UserMenu />,
        }}>
        <Stack.Screen name="Notes">
          {() => (
            <VaultBrowser
              files={files}
              cloud
              loading={false}
              refreshing={false}
              importing={false}
              onRefresh={() => {}}
              onOpen={open}
              onImport={() => Alert.alert('Import files', 'Native import is tested separately.')}
              onExport={(file) => Alert.alert('Export a copy', file.title)}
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
          options={{ headerLargeTitle: false, headerTransparent: false }}>
          {() =>
            opened && (
              <PreviewDocument
                path={opened.path}
                body={body}
                draft={draft}
                editing={editing}
                dirty={editing && draft !== body}
                saving={false}
                onDraftChange={setDraft}
                onBeginEditing={() => setEditing(true)}
                onSave={() => {
                  setBody(draft);
                  setEditing(false);
                }}
                onOpenLink={() => false}
              />
            )
          }
        </Stack.Screen>
      </Stack.Navigator>
    </NavigationContainer>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <Preview />
  </SafeAreaProvider>
));
