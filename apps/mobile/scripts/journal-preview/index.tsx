// Synthetic only: real screens/hooks, real local files/SQLite, no personal vault or network.
import * as React from 'react';
import { registerRootComponent } from 'expo';
import { ActivityIndicator, Pressable, Text } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import * as SplashScreen from 'expo-splash-screen';
import * as SecureStore from 'expo-secure-store';
import JournalScreen from '../../app/journal/index';
import DayScreen from '../../app/journal/[date]';
import FixWordsScreen from '../../app/journal/fix/[segmentId]';
import ReviewScreen from '../../app/review';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { resetFixture } from './storage';
import { failNextRecoverySave } from './recovery';

const Stack = createNativeStackNavigator();
const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error) => console.warn('[synthetic-journal-test]', String(error)),
  }),
  defaultOptions: { queries: { retry: false } },
});
function App() {
  const [ready, setReady] = React.useState(false);
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    void (async () => {
      await SecureStore.deleteItemAsync('journal-storage-synthetic_journal_ui');
      await resetFixture();
      await SplashScreen.hideAsync();
      setReady(true);
    })();
  }, []);
  if (!ready) return <ActivityIndicator />;
  return (
    <QueryClientProvider client={queryClient}>
      <SafeAreaProvider>
        <NavigationContainer theme={NAV_THEME[colorScheme === 'dark' ? 'dark' : 'light']}>
          <Stack.Navigator>
            <Stack.Screen
              name="journal"
              component={JournalScreen}
              options={{
                ...LARGE_TITLE_SCREEN_OPTIONS,
                headerRight: () => (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Fail next save"
                    onPress={failNextRecoverySave}>
                    <Text style={{ color: '#0A84FF' }}>Test</Text>
                  </Pressable>
                ),
              }}
            />
            <Stack.Screen name="day" component={DayScreen} options={LARGE_TITLE_SCREEN_OPTIONS} />
            <Stack.Screen name="fix" component={FixWordsScreen} />
            <Stack.Screen
              name="review"
              component={ReviewScreen}
              options={LARGE_TITLE_SCREEN_OPTIONS}
            />
          </Stack.Navigator>
        </NavigationContainer>
      </SafeAreaProvider>
    </QueryClientProvider>
  );
}
registerRootComponent(App);
