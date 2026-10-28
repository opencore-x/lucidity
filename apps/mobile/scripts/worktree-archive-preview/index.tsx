import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ArchivedWorktreesScreen from '../../components/code/archived-worktrees-screen';
import { Toast } from '../../components/Toast';
import { useToastStore } from '../../stores/toastStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { FONT_ASSETS } from '../../lib/fonts';
import { getSharedRoomClient, reset, restoreCount, setSampleCount, useComputerStore } from './mocks';
setSampleCount(1);
const client = new QueryClient();
function Preview() {
  const [loaded] = useFonts(FONT_ASSETS);
  const { colorScheme, setColorScheme } = useColorScheme();
  const online = useComputerStore((s) => s.online);
  const fail = useComputerStore((s) => s.fail);
  const [settingsOpened, setSettingsOpened] = React.useState(false);
  const [count, setCount] = React.useState(0);
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  const archiveToast = () =>
    useToastStore.getState().showToast(
      'Worktree archived',
      () => {
        void getSharedRoomClient()
          .workspaces({ action: 'restore' })
          .then(() => client.invalidateQueries());
      },
      { durationMs: 8000, onSettings: () => setSettingsOpened(true) }
    );
  return (
    <View
      style={{
        flex: 1,
        paddingTop: 60,
        backgroundColor: colorScheme === 'dark' ? '#111' : '#fff',
      }}>
      <Text style={{ color: colorScheme === 'dark' ? '#fff' : '#000', textAlign: 'center' }}>
        Synthetic archive preview. Restore calls: {count}
        {settingsOpened ? ' · Settings opened' : ''}
      </Text>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        <Button
          title="Theme"
          onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
        />
        <Button title="Toast" onPress={archiveToast} />
        <Button
          title="Reset"
          onPress={() => {
            reset();
            setCount(0);
            void client.invalidateQueries();
          }}
        />
        <Button title="Count" onPress={() => setCount(restoreCount())} />
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        <Button
          title={online ? 'Disconnect' : 'Reconnect'}
          onPress={() => useComputerStore.setState({ online: !online })}
        />
        <Button
          title={fail ? 'Allow restore' : 'Fail restore'}
          onPress={() => useComputerStore.setState({ fail: !fail })}
        />
      </View>
      <ArchivedWorktreesScreen />
      <Toast />
    </View>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={client}>
      <Preview />
    </QueryClientProvider>
  </SafeAreaProvider>
));
