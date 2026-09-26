import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Button, Text, View } from 'react-native';
import { useFonts } from 'expo-font';
import { FONT_ASSETS } from '../../lib/fonts';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { useSheetStore } from '../../stores/sheetStore';
import { useToastStore } from '../../stores/toastStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { projects, tasks, birthday, rejectNextSave } from './api';
import TaskTrashScreen from '../../components/TaskTrashScreen';

const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Fixture() {
  const [fontsLoaded] = useFonts(FONT_ASSETS);
  const { colorScheme, setColorScheme } = useColorScheme();
  const toast = useToastStore();
  const [showTrash, setShowTrash] = React.useState(false);
  const open = () => useSheetStore.getState().openSheet(tasks[0]);
  React.useEffect(() => {
    if (fontsLoaded) open();
  }, [fontsLoaded]);
  if (showTrash) return (
    <View style={{ flex: 1, paddingTop: 70 }}>
      <Button title="Back to preview" onPress={() => setShowTrash(false)} />
      <TaskTrashScreen />
    </View>
  );
  return (
    <View
      style={{
        flex: 1,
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
      <Button title="Annual birthday" onPress={() => useSheetStore.getState().openSheet(birthday)} />
      <Button title="Open Trash" onPress={() => setShowTrash(true)} />
      <Button
        title="Empty task"
        onPress={() =>
          useSheetStore.getState().openSheet(tasks.find((task) => task.id === 'empty-task')!)
        }
      />
      <Button
        title="Change theme"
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
    </View>
  );
}
registerRootComponent(() => (
  <QueryClientProvider client={client}>
    <SafeAreaProvider><Fixture /></SafeAreaProvider>
  </QueryClientProvider>
));
