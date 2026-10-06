import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, LogBox, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RunReview from '../../components/code/run-review-screen';
import { LucidRoomClient, setSharedRoomClient } from '../../lib/roomClient';
import { useComputerStore } from '../../stores/computerStore';
import { useComputerDraftStore } from '../../stores/computerDraftStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { FONT_ASSETS } from '../../lib/fonts';
import { NAV_THEME } from '../../lib/theme';
LogBox.ignoreLogs(['Failed to initialize devtools client']);
const account = 'recovery-fixture';
useComputerStore.setState({
  account,
  presence: {
    type: 'presence',
    daemonConnected: true,
    runtime: null,
    computer: { id: '019c3705-bee7-7d39-aed8-18bfd0344880' } as never,
  },
});
void useComputerDraftStore.getState().activate(account);
const client = new LucidRoomClient({
  url: 'ws://127.0.0.1:8117',
  getToken: async () => 'fixture',
  onStatus: (status) => useComputerStore.getState().connection(account, status),
});
setSharedRoomClient(client);
void client.connect();
const cache = new QueryClient();
const Stack = createNativeStackNavigator();
function Screen() {
  const connected = useComputerStore((s) => s.status === 'open');
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <View style={{ flex: 1 }}>
      <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
        <Button
          title={connected ? 'Disconnect' : 'Reconnect'}
          onPress={() => (connected ? client.close() : client.reconnect())}
        />
        <Button
          title="Appearance"
          onPress={() =>
            setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
          }
        />
      </View>
      <RunReview />
    </View>
  );
}
function Preview() {
  const [loaded] = useFonts(FONT_ASSETS);
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  return (
    <NavigationContainer theme={NAV_THEME[colorScheme]}>
      <Stack.Navigator>
        <Stack.Screen
          name="review"
          component={Screen}
          initialParams={{
            id: '019c3705-bee7-7d39-aed8-18bfd0344870',
            repoId: 'fixture',
          }}
        />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={cache}>
      <Preview />
    </QueryClientProvider>
  </SafeAreaProvider>
));
