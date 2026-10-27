import * as React from 'react';
import { registerRootComponent } from 'expo';
import { Host, Button, Column } from '@expo/ui';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { StatusBar } from 'expo-status-bar';
import MessagingSafetyScreen from '../../components/messaging-safety-screen';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { navigationRef } from './router';
import { reset, person } from './api';

const Stack = createNativeStackNavigator();
const client = new QueryClient();
function Settings() {
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <Host style={{ flex: 1 }}>
      <Column style={{ padding: 24 }}>
        <Button label="Report a message" onPress={() => navigationRef.navigate('safety', { userId: person.userId, handle: person.handle, messageId: '01900000-0000-7000-8000-0000000000b1' })} />
        <Button label="Report a profile" onPress={() => navigationRef.navigate('safety', { contentType: 'profile', contentId: person.userId })} />
        <Button label="Report a shared task" onPress={() => navigationRef.navigate('safety', { contentType: 'task', contentId: '01900000-0000-7000-8000-0000000000b2' })} />
        <Button label="Unavailable content" onPress={() => navigationRef.navigate('safety', { contentType: 'task', contentId: '01900000-0000-7000-8000-0000000000b3' })} />
        <Button label="Blocked people" onPress={() => navigationRef.navigate('safety')} />
        <Button label="Toggle theme" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
        <Button label="Reset fixture" onPress={() => { reset(); client.clear(); }} />
      </Column>
    </Host>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    void SplashScreen.hideAsync();
  }, []);
  return (
    <NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
      <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
      <Stack.Navigator
        screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}
      >
        <Stack.Screen
          name="settings"
          component={Settings}
          options={{ title: 'Safety preview' }}
        />
        <Stack.Screen name="safety" component={MessagingSafetyScreen} />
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
