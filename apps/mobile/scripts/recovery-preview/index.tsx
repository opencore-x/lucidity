import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, LogBox, Text, View, Platform, StatusBar } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import RunReview from '../../components/code/run-review-screen';
import AutomationRun from '../../components/automations/AutomationRunScreen';
import { AutomationSnapshotSchema } from '@lucidity/shared';
import { useAutomationStore } from '../../stores/automationStore';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { navigationRef } from '../goals-preview/router';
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
const workflow = {
  version: 1,
  attempts: 2,
  possibleAdditionalCost: true,
  steps: [
    { key: 'Collect context', status: 'completed', attempts: 1 },
    { key: 'Generate briefing', status: 'completed', attempts: 2 },
    { key: 'Save briefing', status: 'completed', attempts: 1 },
    { key: 'Deliver notification', status: 'uncertain', attempts: 1 },
  ],
};
useAutomationStore.setState({
  snapshot: AutomationSnapshotSchema.parse({
    jobs: [],
    runs: [
      {
        id: 'workflow-fixture',
        jobId: 'builtin:briefing',
        jobName: 'Daily briefing',
        stage: 'builtin',
        trigger: 'scheduled',
        status: 'interrupted',
        startedAt: new Date().toISOString(),
        summary:
          'Your briefing was saved. Check whether the notification arrived before running it again.',
        workflow,
      },
    ],
    pendingRuns: [],
    scheduledWork: false,
    connections: { figma: false, pinterest: false },
  }),
});
function Menu() {
  const connected = useComputerStore((s) => s.status === 'open');
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <View style={{ flex: 1, paddingTop: 190, gap: 24 }}>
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
      <Button
        title="Interrupted work"
        onPress={() =>
          navigationRef.navigate('review', {
            id: '019c3705-bee7-7d39-aed8-18bfd0344870',
            repoId: 'fixture',
          })
        }
      />
      <Button
        title="Saved workflow progress"
        onPress={() =>
          navigationRef.navigate('workflow', { id: 'workflow-fixture' })
        }
      />
    </View>
  );
}
function Preview() {
  const [loaded, fontError] = useFonts(
    Platform.OS === 'android'
      ? Object.fromEntries(
          [
            '400Regular',
            '500Medium',
            '600SemiBold',
            '700Bold',
            '800ExtraBold',
          ].map((weight) => [
            `DMSans_${weight}`,
            `http://localhost:8116/__preview/font/${weight}`,
          ]),
        )
      : FONT_ASSETS,
  );
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (fontError) return <Text>{fontError.message}</Text>;
  if (!loaded) return <Text>Loading preview fonts…</Text>;
  return (
    <>
      <StatusBar
        barStyle={colorScheme === 'dark' ? 'light-content' : 'dark-content'}
      />
      <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
        <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
          <Stack.Screen
            name="preview"
            component={Menu}
            options={{ title: 'Preview' }}
          />
          <Stack.Screen
            name="review"
            component={RunReview}
            initialParams={{
              id: '019c3705-bee7-7d39-aed8-18bfd0344870',
              repoId: 'fixture',
            }}
          />
          <Stack.Screen name="workflow" component={AutomationRun} />
        </Stack.Navigator>
      </NavigationContainer>
    </>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={cache}>
      <Preview />
    </QueryClientProvider>
  </SafeAreaProvider>
));
