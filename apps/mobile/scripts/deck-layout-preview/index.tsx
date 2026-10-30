import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, ScrollView, Text, TextInput, LogBox } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import DashboardScreen from '../../app/(tabs)/(dashboard)/deck';
import { FONT_ASSETS } from '../../lib/fonts';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { NAV_THEME } from '../../lib/theme';
import { useColorScheme } from '../../hooks/useColorScheme';
import { navigationRef } from './router';
import { refreshCards } from './mocks';

// Standalone Metro has no Expo devtools connection; keep its warning off the fixture.
LogBox.ignoreAllLogs();
const Stack = createNativeStackNavigator();
const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
function Controls() {
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <ScrollView
      contentInsetAdjustmentBehavior="automatic"
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={{ padding: 24, gap: 20 }}>
      <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black' }}>
        Synthetic layout fixture. No account or API requests.
      </Text>
      <Button title="Dark appearance" onPress={() => setColorScheme('dark')} />
      <Button title="Light appearance" onPress={() => setColorScheme('light')} />
      <Button
        title="Reload cards"
        onPress={() => {
          void refreshCards();
          navigationRef.goBack();
        }}
      />
      <TextInput
        accessibilityLabel="Keyboard layout check"
        placeholder="Open the keyboard"
        style={{ color: colorScheme === 'dark' ? 'white' : 'black', minHeight: 48 }}
      />
      <Button title="Back to dashboard" onPress={() => navigationRef.goBack()} />
    </ScrollView>
  );
}
function Fixture() {
  const [loaded] = useFonts(FONT_ASSETS);
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  return (
    <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
      <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
        <Stack.Screen name="index" component={DashboardScreen} />
        <Stack.Screen name="controls" component={Controls} options={{ title: 'Layout checks' }} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={client}>
      <Fixture />
    </QueryClientProvider>
  </SafeAreaProvider>
));
