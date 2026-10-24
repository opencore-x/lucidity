import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { View, ScrollView, Button, Text, Platform } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import ThreadScreen from '../../app/chat/[id]';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { useComputerStore } from '../../stores/computerStore';
import { me } from './api';
import { useSheetStore } from '../../stores/sheetStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { FONT_ASSETS } from '../../lib/fonts';
import { navigationRef } from '../mentions-preview/mocks';
import RepositoryRoutingScreen from '../../components/repository-routing/screen';
import { scenario, tasks, sourceId, collide, routingScenario } from './api';
import type { LucidInvocation } from '@lucidity/shared';
const Stack = createNativeStackNavigator();
const fonts =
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
          `http://10.0.2.2:4231/__preview/font/${weight}`,
        ]),
      )
    : FONT_ASSETS;
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Menu() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const open = (
    kind: 'comment' | 'message',
    status: LucidInvocation['status'],
    other = false,
    older = false,
  ) => {
    client.clear();
    scenario(status, kind, other, older);
    if (kind === 'comment')
      useSheetStore.getState().openSheet(tasks[0], undefined, sourceId);
    else navigationRef.navigate('chat', { id: 'thread' });
  };
  return (
    <ScrollView contentContainerStyle={{ padding: 20, gap: 10 }}>
      <Button
        title="Appearance"
        onPress={() =>
          setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
        }
      />
      <Button
        title="Repository request"
        onPress={() => {
          client.clear();
          routingScenario();
          useComputerStore.setState({
            account: me.id,
            presence: {
              type: 'presence',
              daemonConnected: true,
              runtime: null,
              computer: {
                id: '01900000-0000-7000-8000-000000000800',
                name: 'Fixture computer',
              } as never,
            },
          });
          navigationRef.navigate('chat', { id: 'thread' });
        }}
      />
      {(
        ['queued', 'running', 'completed', 'failed', 'invalidated'] as const
      ).map((status) => (
        <View key={status}>
          <Button
            title={`Comment ${status}`}
            onPress={() => open('comment', status)}
          />
          <Button
            title={`Chat ${status}`}
            onPress={() => open('message', status)}
          />
        </View>
      ))}
      <Button
        title="Other person's request"
        onPress={() => open('message', 'running', true)}
      />
      <Button
        title="Older request link"
        onPress={() => open('message', 'completed', false, true)}
      />
      <Button
        title="Handle collision"
        onPress={() => {
          open('comment', 'queued');
          collide();
        }}
      />
    </ScrollView>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, fontError] = useFonts(fonts);
  React.useEffect(() => {
    if (loaded || fontError) void SplashScreen.hideAsync();
  }, [loaded, fontError]);
  if (!loaded)
    return (
      <View style={{ padding: 40, backgroundColor: 'white', flex: 1 }}>
        <Text style={{ color: 'black' }}>
          {fontError
            ? `Preview fonts failed: ${fontError.message}`
            : 'Loading preview fonts...'}
        </Text>
      </View>
    );
  return (
    <SafeAreaProvider>
      <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
        <Stack.Navigator>
          <Stack.Screen
            name="menu"
            component={Menu}
            options={{ title: 'Lucid preview' }}
          />
          <Stack.Screen name="chat" component={ThreadScreen} />
          <Stack.Screen name="repository" component={RepositoryRoutingScreen} />
          <Stack.Screen
            name="destination"
            component={() => <Text>Saved Code worktree</Text>}
          />
        </Stack.Navigator>
        <GlobalTaskSheet />
      </NavigationContainer>
    </SafeAreaProvider>
  );
}
registerRootComponent(() => (
  <QueryClientProvider client={client}>
    <Preview />
  </QueryClientProvider>
));
