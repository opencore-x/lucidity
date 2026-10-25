import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import {
  SafeAreaProvider,
  SafeAreaInsetsContext,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { NavigationContainer, useRoute } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { createBottomTabNavigator } from 'expo-router/build/react-navigation/bottom-tabs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ArchivedWorktrees from '../../app/(tabs)/(code)/archived-worktrees';
import RepoSettings from '../../app/(tabs)/(code)/repo-settings';
import { Toast } from '../../components/Toast';
import { LucidTabBar } from '../../components/tabbar/LucidTabBar';
import { RealBottomInsetProvider } from '../../components/tabbar/chrome';
import { FONT_ASSETS } from '../../lib/fonts';
import { NAV_THEME } from '../../lib/theme';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { useColorScheme } from '../../hooks/useColorScheme';
import { navigationRef, navigationChanged, useRouter, router } from './router';
const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
const client = new QueryClient();
function CodeHome() {
  const route = useRoute();
  const worker = (route.params as { worker?: string } | undefined)?.worker;
  const router = useRouter();
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      {worker ? <Text>Opened worktree: {worker}</Text> : null}
      <Button
        title="Repo settings"
        onPress={() => router.push({ pathname: '/repo-settings', params: { repoId: 'example' } })}
      />
      <Button
        title="Theme"
        onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
      />
    </View>
  );
}
function CodeStack() {
  return (
    <Stack.Navigator initialRouteName="index" screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
      <Stack.Screen name="index" component={CodeHome} options={{ title: 'Code' }} />
      <Stack.Screen
        name="archived-worktrees"
        component={ArchivedWorktrees}
        initialParams={{ repoId: 'example' }}
      />
      <Stack.Screen
        name="repo-settings"
        component={RepoSettings}
        initialParams={{ repoId: 'example' }}
      />
    </Stack.Navigator>
  );
}
function Dashboard() {
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <Text>Preview Dashboard</Text>
    </View>
  );
}
function Preview() {
  const [loaded] = useFonts(FONT_ASSETS);
  const insets = useSafeAreaInsets();
  const { colorScheme } = useColorScheme();
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  if (!loaded) return null;
  return (
    <NavigationContainer
      ref={navigationRef}
      onReady={() => router.push({ pathname: '/archived-worktrees', params: { repoId: 'example' } })}
      onStateChange={navigationChanged}
      theme={NAV_THEME[colorScheme]}>
      <RealBottomInsetProvider value={insets.bottom}>
        <SafeAreaInsetsContext.Provider value={{ ...insets, bottom: 0 }}>
          <Tabs.Navigator
            initialRouteName="(code)"
            screenOptions={{ headerShown: false, tabBarStyle: { position: 'absolute' } }}
            tabBar={(props) => (
              <LucidTabBar {...props} insets={insets} showLucid={false} onLucidPress={() => {}} />
            )}>
            <Tabs.Screen name="(dashboard)" component={Dashboard} />
            <Tabs.Screen name="(code)" component={CodeStack} />
            <Tabs.Screen name="(chat)" component={Dashboard} />
            <Tabs.Screen name="(search)" component={Dashboard} />
          </Tabs.Navigator>
          <Toast />
        </SafeAreaInsetsContext.Provider>
      </RealBottomInsetProvider>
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
