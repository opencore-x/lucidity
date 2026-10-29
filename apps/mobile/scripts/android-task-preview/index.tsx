import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Button, NativeModules, ScrollView, Text, View } from 'react-native';
import { useFonts } from 'expo-font';
import { FONT_ASSETS } from '../../lib/fonts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import SharedTaskScreen from '../../components/TaskSheet/SharedTaskScreen';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSheetStore } from '../../stores/sheetStore';
import { useToastStore } from '../../stores/toastStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { projects, tasks, birthday, rejectNextSave, seedTrashFixture } from './api';
import TaskTrashScreen from '../../components/TaskTrashScreen';
import { TaskHandoffScreen } from '../../components/TaskSheet/TaskHandoffScreen';
import { useFixtureNavigation } from './router';
import { useFixtureComputer } from './computer';

const previewOrigin = new URL(NativeModules.SourceCode.getConstants().scriptURL).origin;
const fontWeights = ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'];
const fonts = Object.fromEntries(Object.keys(FONT_ASSETS).map((name, index) => [name, { uri: `${previewOrigin}/__preview/font/${fontWeights[index]}` }]));

const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Fixture() {
  const [fontsLoaded, fontError] = useFonts(fonts);
  const { colorScheme, setColorScheme } = useColorScheme();
  const toast = useToastStore();
  const [showTrash, setShowTrash] = React.useState(false);
  const route = useFixtureNavigation((state) => state.route);
  const computer = useFixtureComputer();
  const open = () => useSheetStore.getState().openSheet(tasks[0]);
  if (!fontsLoaded) return <Text>{fontError ? `Preview fonts failed: ${fontError.message}` : 'Loading preview fonts…'}</Text>;
  if (route && typeof route !== 'string' && route.pathname === '/task/[id]') return (
    <View style={{ flex: 1, paddingTop: 60 }}>
      <Button title="Back to preview" onPress={() => { useSheetStore.getState().resetState(); useFixtureNavigation.setState({ route: null }); }} />
      <SharedTaskScreen />
      <GlobalTaskSheet />
    </View>
  );
  if (route) return (
    <View style={{ flex: 1, paddingTop: 60, backgroundColor: colorScheme === 'dark' ? '#121212' : '#fafafa' }}>
      <Button title="Back to preview" onPress={() => useFixtureNavigation.setState({ route: null })} />
      {typeof route !== 'string' && route.pathname.endsWith('/task-handoff') ? (
        <TaskHandoffScreen taskId={route.params!.taskId} />
      ) : (
        <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black', fontSize: 17, padding: 20 }}>
          {computer.worker ? `Started ${computer.worker}` : 'Started Lucid'}
          {'\n'}{computer.prompt}
        </Text>
      )}
    </View>
  );
  if (showTrash) return (
    <View style={{ flex: 1, paddingTop: 70 }}>
      <Button title="Back to preview" onPress={() => setShowTrash(false)} />
      <TaskTrashScreen />
    </View>
  );
  return (
    <ScrollView
      contentContainerStyle={{
        flexGrow: 1,
        paddingTop: 70,
        paddingHorizontal: 24,
        gap: 20,
        backgroundColor: colorScheme === 'dark' ? '#121212' : '#fafafa',
      }}>
      <Text
        style={{
          color: colorScheme === 'dark' ? 'white' : 'black',
          fontSize: 24,
        }}>
        Task sheet preview
      </Text>
      <Text style={{ color: '#888' }}>Synthetic data · no account or network access</Text>
      <Button title="Open task" onPress={open} />
      <Button title="Shared comment link" onPress={() => useFixtureNavigation.setState({ route: {
        pathname: '/task/[id]', params: { id: tasks[0].id, commentId: '01a00000-0000-7000-8000-000000000031' },
      } })} />
      <Button title={computer.offline ? 'Reconnect computer' : 'Disconnect computer'} onPress={() => useFixtureComputer.setState({ offline: !computer.offline })} />
      <Button title="Annual birthday" onPress={() => useSheetStore.getState().openSheet(birthday)} />
      <Button title="Trash deletion fixture" onPress={() => { seedTrashFixture(); client.clear(); setShowTrash(true); }} />
      <Button title="Open Trash" onPress={() => setShowTrash(true)} />
      <Button
        title="Empty task"
        onPress={() =>
          useSheetStore.getState().openSheet(tasks.find((task) => task.id === 'empty-task')!)
        }
      />
      <Button
        title={colorScheme === 'dark' ? 'Use light theme' : 'Use dark theme'}
        onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
      />
      <Button
        title="Read-only task"
        onPress={() => {
          projects[0].userAccess = 'view';
          client.clear();
          open();
        }}
      />
      <Button
        title="Editable task"
        onPress={() => {
          projects[0].userAccess = 'owner';
          client.clear();
          open();
        }}
      />
      <Button
        title="Fail next save"
        onPress={() => {
          rejectNextSave();
          open();
        }}
      />
      {toast.visible ? (
        <Button title={`${toast.message} · Undo`} onPress={toast.handleUndo} />
      ) : null}
      <GlobalTaskSheet />
    </ScrollView>
  );
}
registerRootComponent(() => (
  <QueryClientProvider client={client}>
    <SafeAreaProvider><Fixture /></SafeAreaProvider>
  </QueryClientProvider>
));
