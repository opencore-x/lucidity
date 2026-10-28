import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Host, Button, Text, Column } from '@expo/ui';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import AiFeaturesScreen from '../../components/ai-features-screen';
import { askAiConsent } from '../../hooks/useAiConsent';
import AccountDeletionScreen from '../../components/account-deletion-screen';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { navigationRef } from './router';
import { usePreview } from './cleanup';

const Stack = createNativeStackNavigator();
const client = new QueryClient();
function Settings() {
  return (
    <Host style={{ flex: 1 }}>
      <Column style={{ padding: 24 }}>
        <Button label="AI consent" onPress={() => navigationRef.navigate('consent')} />
        <Button
          label="Ask AI consent"
          onPress={() => {
            void askAiConsent().then(() => client.invalidateQueries({ queryKey: ['ai-consent'] }));
          }}
        />
        <Button label="Delete account" onPress={() => navigationRef.navigate('delete')} />
      </Column>
    </Host>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const accepted = usePreview((s) => s.accepted);
  React.useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  if (accepted)
    return (
      <Host style={{ flex: 1 }}>
        <Column style={{ padding: 48 }}>
          <Text>Signed out</Text>
          <Text>Deletion accepted for the synthetic account.</Text>
        </Column>
      </Host>
    );
  return (
    <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack.Navigator screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="settings" component={Settings} options={{ title: 'Account' }} />
        <Stack.Screen name="delete" component={AccountDeletionScreen} />
        <Stack.Screen name="consent" component={AiFeaturesScreen} />
      </Stack.Navigator>
    </NavigationContainer>
  );
}
registerRootComponent(() => (
  <GestureHandlerRootView style={{ flex: 1 }}>
    <SafeAreaProvider>
      <QueryClientProvider client={client}>
        <Preview />
      </QueryClientProvider>
    </SafeAreaProvider>
  </GestureHandlerRootView>
));
