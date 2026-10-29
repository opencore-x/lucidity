import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Button, Text, View, ScrollView } from 'react-native';
import { useFonts } from 'expo-font';
import { FONT_ASSETS } from '../../lib/fonts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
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

const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Fixture() {
  const [fontsLoaded] = useFonts(FONT_ASSETS);
  const { colorScheme, setColorScheme } = useColorScheme();
  const toast = useToastStore();
  const [showTrash, setShowTrash] = React.useState(false);
  const route = useFixtureNavigation((state) => state.route);
  const computer = useFixtureComputer();
  const open = () => useSheetStore.getState().openSheet(tasks[0]);
  React.useEffect(() => {
    if (fontsLoaded) open();
  }, [fontsLoaded]);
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
