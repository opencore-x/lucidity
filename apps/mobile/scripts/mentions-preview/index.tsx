import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { View, Text, Button } from 'react-native';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import ThreadScreen from '../../components/chat/thread-screen';
import NotificationsScreen from '../../app/notifications';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { useSheetStore } from '../../stores/sheetStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME, COLORS } from '../../lib/theme';
import { FONT_ASSETS } from '../../lib/fonts';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { navigationRef } from './mocks';
import { commentId, tasks, setMode, writes } from './api';
const Stack = createNativeStackNavigator();
const client = new QueryClient({
  defaultOptions: { queries: { retry: false }, mutations: { retry: false } },
});
function Menu() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const open = (mode: Parameters<typeof setMode>[0]) => {
    client.clear();
    setMode(mode);
    useSheetStore.getState().openSheet(tasks[0], undefined, commentId);
  };
  const openScreen = (screen: 'chat' | 'activity') => {
    client.clear();
    setMode('normal');
    navigationRef.navigate(
      screen,
      screen === 'chat' ? { id: 'thread' } : undefined,
    );
  };
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <Button
        title="Appearance"
        onPress={() =>
          setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
        }
      />
      <Button title="Open chat" onPress={() => openScreen('chat')} />
      <Button title="Open Activity" onPress={() => openScreen('activity')} />
      <Button title="Linked comment" onPress={() => open('normal')} />
      <Button title="Older comment" onPress={() => open('older')} />
      <Button title="Deleted comment" onPress={() => open('missing')} />
      <Button title="Offline comment" onPress={() => open('offline')} />
      <Button
        title="Inspect actions"
        onPress={() =>
          navigationRef.navigate('destination', {
            target: JSON.stringify(writes),
          })
        }
      />
    </View>
  );
}
function Destination({ route }: any) {
  const { colorScheme } = useColorScheme();
  return (
    <View style={{ padding: 24 }}>
      <Text style={{ color: COLORS[colorScheme].foreground }}>
        {route.params.target}
      </Text>
    </View>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded] = useFonts(FONT_ASSETS);
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  return (
    <SafeAreaProvider>
      <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
        <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
          <Stack.Screen
            name="menu"
            component={Menu}
            options={{ title: 'Mention preview' }}
          />
          <Stack.Screen name="chat" component={ThreadScreen} />
          <Stack.Screen name="activity" component={NotificationsScreen} />
          <Stack.Screen name="destination" component={Destination} />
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
