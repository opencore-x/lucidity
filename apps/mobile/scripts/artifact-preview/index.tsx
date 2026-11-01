import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import * as FileSystem from 'expo-file-system/legacy';
import { useFonts } from 'expo-font';
import { View, Text, Button } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatSurface } from '../../components/native/lucidChat';
import NotesScreen from '../../app/(tabs)/(dashboard)/notes';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { navigationRef, enableSampleFileActions } from './mocks';
import files from './files.json';
import { Stability } from './Stability';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
const fonts = Object.fromEntries(['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(weight => [`DMSans_${weight}`, `http://127.0.0.1:4241/__preview/font/${weight}`]));
async function seed() {
  const root = FileSystem.documentDirectory + 'ArtifactPreview/Artifacts/Lucidity/';
  await FileSystem.makeDirectoryAsync(root, { intermediates: true });
  const options = { sessionType: FileSystem.FileSystemSessionType.FOREGROUND };
  await FileSystem.downloadAsync('http://127.0.0.1:4241/__preview/project.png', root + 'Renamed.png', options);
  await FileSystem.downloadAsync('http://127.0.0.1:4241/__preview/report.pdf', root + 'Review.pdf', options);
}
function Menu() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const [sample, setSample] = React.useState(false);
  return <View style={{ flex: 1, justifyContent: 'center' }}>
    <Button title={sample ? 'Sample file actions enabled' : 'Use sample file actions'} onPress={() => { enableSampleFileActions(); setSample(true); }} />
    <Button title="Loading stability" onPress={() => navigationRef.navigate('stability')} />
    <Button title="Appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    {['Attachment taps', 'Compact attachments', 'Screenshot', 'PDF', 'Waiting', 'Long filename'].map(mode => <Button key={mode} title={mode} onPress={() => {
      if (mode === 'Attachment taps') { enableSampleFileActions(8000); setSample(true); }
      else if (sample) enableSampleFileActions();
      navigationRef.navigate('chat', { mode });
    }} />)}
  </View>;
}
function Chat({ route }: any) {
  const { colorScheme } = useColorScheme();
  const mode = route.params.mode;
  const artifact = mode === 'PDF' ? files['Review.pdf'] : mode === 'Waiting'
    ? { ...files['Project.png'], id: 'a'.repeat(64), name: 'Pending screenshot.png' }
    : mode === 'Long filename' ? { ...files['Project.png'], name: 'Project settings and navigation with larger accessibility text.png', caption: 'Saved output remains available after the coding checkout is removed.' } : files['Project.png'];
  const artifacts = mode === 'Compact attachments' ? [
    { ...files['Project.png'], name: 'chat-status-waiting-dark.png', caption: 'Your message stays prominent. Lucid’s waiting status, explanation and Cancel action sit below the bubble. Native iPhone preview with sample data.' },
    { ...files['Review.pdf'], caption: 'Design review, including the waiting state, reply attribution and keyboard spacing.' },
  ] : [artifact];
  return <ChatSurface messages={mode === 'Attachment taps' ? Array.from({ length: 40 }, (_, i) => ({
    id: `history-${i}`, role: 'lucid' as const, state: 'done' as const,
    text: `Preview message ${i + 1}. Tap ordinary text to resume typing.`,
    ...(i % 3 === 0 ? { artifacts } : {}),
  })) : [
    { id: 'u-1', role: 'user', text: 'Show me the result.' },
    { id: 'l-2', role: 'lucid', text: 'Here are the previews. Tap an attachment to open it.', artifacts, state: 'done' },
  ]} emptyHint="" sending={false} dark={colorScheme === 'dark'} scheme={colorScheme} readOnly={mode !== 'Attachment taps'} onSubmit={() => {}} placeholder="Attachment tap composer" />;
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, fontError] = useFonts(fonts);
  const [ready, setReady] = React.useState(false);
  const [failure, setFailure] = React.useState('');
  React.useEffect(() => { void seed().then(() => setReady(true)).catch(error => setFailure(String(error))); }, []);
  React.useEffect(() => { if ((loaded && ready) || fontError || failure) void SplashScreen.hideAsync(); }, [loaded, ready, fontError, failure]);
  if (!loaded || !ready) return <Text>{failure || fontError?.message || 'Preparing preview…'}</Text>;
  return <GestureHandlerRootView><SafeAreaProvider onLayout={() => { void SplashScreen.hideAsync(); }}><QueryClientProvider client={client}>
    <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
      <Stack.Navigator screenOptions={{ headerLargeTitle: false, headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="menu" component={Menu} options={{ title: 'Attachment preview' }} />
        <Stack.Screen name="chat" component={Chat} options={{ title: 'Lucidity' }} />
        <Stack.Screen name="stability" component={Stability} options={{ title: 'Attachment stability' }} />
        <Stack.Screen name="notes" component={NotesScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  </QueryClientProvider></SafeAreaProvider></GestureHandlerRootView>;
}
registerRootComponent(Preview);
