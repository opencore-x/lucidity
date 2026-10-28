import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { View, Text, Button, Modal } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import ThreadScreen from '../../components/chat/thread-screen';
import { ConversationTabs } from './navigation-preview';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSheetStore } from '../../stores/sheetStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME, COLORS } from '../../lib/theme';
import { FONT_ASSETS } from '../../lib/fonts';
import { LARGE_TITLE_SCREEN_OPTIONS } from '../../lib/headerConfig';
import { navigationRef } from './mocks';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
function Menu() {
  const { colorScheme, setColorScheme } = useColorScheme();
  return <View style={{ flex: 1, justifyContent: 'center' }}>
    <Button title="Appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    <Button title="Chat with navigation" onPress={() => navigationRef.navigate('tabs', { screen: '(chat)', params: { screen: 'conversation', params: { id: 'thread' }, initial: false } })} />
    <Button title="Open chat" onPress={() => navigationRef.navigate('chat', { id: 'thread' })} />
  </View>;
}
function Destination({ route }: any) {
  const { colorScheme } = useColorScheme();
  return <View style={{ padding: 30, paddingTop: 180 }}><Text style={{ color: COLORS[colorScheme].foreground }}>{route.params.title}</Text><Text style={{ color: COLORS[colorScheme].foreground }}>{route.params.target}</Text></View>;
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded] = useFonts(FONT_ASSETS);
  const task = useSheetStore(s => s.taskStack[0]);
  React.useEffect(() => { if (loaded) void SplashScreen.hideAsync(); }, [loaded]);
  if (!loaded) return null;
  return <SafeAreaProvider><NavigationContainer ref={navigationRef} theme={NAV_THEME[colorScheme]}>
    <Stack.Navigator screenOptions={LARGE_TITLE_SCREEN_OPTIONS}>
      <Stack.Screen name="menu" component={Menu} options={{ title: 'Chat preview' }} />
      <Stack.Screen name="chat" component={ThreadScreen} />
      <Stack.Screen name="tabs" component={ConversationTabs} options={{ headerShown: false }} />
      <Stack.Screen name="destination" component={Destination} />
    </Stack.Navigator>
    <Modal visible={!!task} onRequestClose={() => useSheetStore.getState().resetState()}>
      <View style={{ flex: 1, backgroundColor: COLORS[colorScheme].background, padding: 30, paddingTop: 180 }}>
        <Text style={{ color: COLORS[colorScheme].foreground }}>Opened task: {task?.title}</Text>
        <Button title="Close" onPress={() => useSheetStore.getState().resetState()} />
      </View>
    </Modal>
  </NavigationContainer></SafeAreaProvider>;
}
registerRootComponent(() => <GestureHandlerRootView style={{ flex: 1 }}><QueryClientProvider client={client}><Preview /></QueryClientProvider></GestureHandlerRootView>);
