import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import { StatusBar } from 'expo-status-bar';
import * as SplashScreen from 'expo-splash-screen';
import { ActivityIndicator, Text, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider, SafeAreaInsetsContext, useSafeAreaInsets } from 'react-native-safe-area-context';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { createBottomTabNavigator } from 'expo-router/build/react-navigation/bottom-tabs';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DayPlanningScreen } from '../../components/day-planning/screen';
import TodayScreen from '../../app/(tabs)/(dashboard)/today';
import DueTasksScreen from '../../app/(tabs)/(dashboard)/due-today';
import DashboardScreen from '../../app/(tabs)/(dashboard)/index';
import DeckScreen from '../../app/(tabs)/(dashboard)/deck';
import { GlobalTaskSheet } from '../../components/TaskSheet/GlobalTaskSheet';
import { LucidTabBar } from '../../components/tabbar/LucidTabBar';
import { RealBottomInsetProvider } from '../../components/tabbar/chrome';
import { CardStudioProvider } from '../../hooks/useCardStudio';
import { useColorScheme } from '../../hooks/useColorScheme';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { FONTS } from '../../lib/fonts';
import { NAV_THEME } from '../../lib/theme';
import { getApiUrl } from './api';
import { navigationChanged, navigationRef } from './router';

const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
const Stack = createNativeStackNavigator();
const Tabs = createBottomTabNavigator();
function Dashboard() {
  return <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
    <Stack.Screen name="index" component={DashboardScreen} />
    <Stack.Screen name="plan" component={DayPlanningScreen} />
    <Stack.Screen name="today" component={TodayScreen} />
    <Stack.Screen name="due-today" component={DueTasksScreen} />
    <Stack.Screen name="deck" component={DeckScreen} />
  </Stack.Navigator>;
}
function OutsidePreview() { return <View><Text>This destination is outside the daily-planning fixture.</Text></View>; }
function Preview() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const [fonts, fontError] = useFonts(Object.fromEntries(Object.entries(FONTS).map(([weight, family]) => [family, `${getApiUrl()}/__preview/font/${weight}`])));
  React.useEffect(() => { if (fonts) void SplashScreen.hideAsync(); }, [fonts]);
  // A test-only switch, available through the local debugger without adding fake chrome to screenshots.
  React.useEffect(() => { (globalThis as any).__planningAppearance = setColorScheme; }, [setColorScheme]);
  if (fontError) return <Text>{fontError.message}</Text>;
  if (!fonts) return <ActivityIndicator />;
  return <NavigationContainer ref={navigationRef} onStateChange={navigationChanged} theme={NAV_THEME[colorScheme]}>
    <StatusBar style={colorScheme === 'dark' ? 'light' : 'dark'} />
    <RealBottomInsetProvider value={insets.bottom}><SafeAreaInsetsContext.Provider value={{ ...insets, bottom: 0 }}>
      <Tabs.Navigator screenOptions={{ headerShown: false, tabBarStyle: { position: 'absolute' } }}
        tabBar={(props) => <LucidTabBar {...props} insets={insets} showLucid onLucidPress={() => {}} />}>
        <Tabs.Screen name="(dashboard)" component={Dashboard} />
        <Tabs.Screen name="(chat)" component={OutsidePreview} />
        <Tabs.Screen name="(search)" component={OutsidePreview} />
      </Tabs.Navigator>
      <GlobalTaskSheet />
    </SafeAreaInsetsContext.Provider></RealBottomInsetProvider>
  </NavigationContainer>;
}
registerRootComponent(() => <GestureHandlerRootView style={{ flex: 1 }}><SafeAreaProvider><QueryClientProvider client={client}>
  <CardStudioProvider><Preview /></CardStudioProvider>
</QueryClientProvider></SafeAreaProvider></GestureHandlerRootView>);
