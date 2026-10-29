import { listen } from './mocks';
import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Button, Text, View } from 'react-native';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Image, VStack } from '@expo/ui/swift-ui';
import {
  ChatSurface,
  HeaderTitle,
  fabGlass,
} from '../../components/native/lucidChat';
import { ChatSwitchTransition } from '../../components/code/ChatSwitchTransition';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { BAR_RESERVED } from '../../components/tabbar/barGeometry';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
const origin = 'http://127.0.0.1:4421';
const fonts = Object.fromEntries(
  ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(
    (weight) => [`DMSans_${weight}`, `${origin}/__preview/font/${weight}`],
  ),
);
function Menu({ navigation }: any) {
  const { colorScheme, setColorScheme } = useColorScheme();
  return (
    <View style={{ flex: 1, justifyContent: 'center' }}>
      <Button
        title="Appearance"
        onPress={() =>
          setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')
        }
      />
      {['uncertain', 'checking', 'working', 'needs_input'].map((state) => (
        <Button
          key={state}
          title={state}
          onPress={() => navigation.navigate('chat', { state })}
        />
      ))}
    </View>
  );
}
function Chat({ navigation, route }: any) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const state = route.params.state;
  const [messages, setMessages] = React.useState<any[]>([
    { id: 'preview-user', role: 'user', text: 'Keep working on the coding session.', state: 'done' },
    { id: 'preview-agent', requestId: '00000000-0000-7000-8000-000000000001', role: 'lucid', text: 'I’m checking the build results.', state: 'streaming', progress: {
      state, checkedAt: Date.now(), lastActivityAt: Date.now() - 900000,
      detail: state === 'needs_input' ? 'Waiting for your approval. Your session is still running.' : state === 'working' ? 'Recent activity was received from the agent.' : state === 'checking' ? 'Checking recent activity. Your session is still running.' : 'No recent activity was received. Your session is still running.',
      assessment: state === 'uncertain' ? 'The last tool was running a build. There is not enough evidence to tell whether it is still progressing.' : undefined,
    } },
  ]);
  React.useEffect(() => listen((action) => setMessages(current => current.map(m => m.progress ? action === 'stop' ? { ...m, state: 'cancelled' } : { ...m, progress: { ...m.progress, state: 'working', checkedAt: Date.now(), detail: 'Recent activity was received from the agent.', assessment: undefined } } : m))), []);
  React.useLayoutEffect(() => {
    navigation.setOptions({
      headerTitle: () => (
        <HeaderTitle
          title="lucidity"
          subtitle="Worktree"
          scheme={colorScheme}
        />
      ),
    });
  }, [state, colorScheme, navigation]);
  return (
    <View style={{ flex: 1 }}>
      <ChatSwitchTransition scheme={colorScheme}>
        {(onReady) => (
          <ChatSurface
            onReady={onReady}
            messages={messages}
            sending={false}
            emptyHint=""
            draftKey={`progress-${state}`}
            dark={colorScheme === 'dark'}
            scheme={colorScheme}
            composerRole="code"
            onSubmit={(text) =>
              setMessages([
                { id: 'preview-user', role: 'user', text, state: 'done' },
              ])
            }
            topInset={insets.top + 44}
            bottomInset={BAR_RESERVED}
            placeholder="You are working in a worktree"
            fab={
              <VStack spacing={12}>
                <Image
                  systemName="square.stack"
                  size={24}
                  color="#0A84FF"
                  modifiers={fabGlass(56)}
                />
                <Image
                  systemName="ellipsis"
                  size={24}
                  color="#0A84FF"
                  modifiers={fabGlass(56)}
                />
              </VStack>
            }
          />
        )}
      </ChatSwitchTransition>
    </View>
  );
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, failure] = useFonts(fonts);
  React.useEffect(() => {
    if (loaded || failure) void SplashScreen.hideAsync();
  }, [loaded, failure]);
  if (!loaded) return <Text>{failure?.message ?? 'Loading preview'}</Text>;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={client}>
          <NavigationContainer theme={NAV_THEME[colorScheme]}>
            <Stack.Navigator
              screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}
            >
              <Stack.Screen
                name="menu"
                component={Menu}
                options={{ title: 'Coding progress preview' }}
              />
              <Stack.Screen
                name="chat"
                component={Chat}
                options={{
                  headerTransparent: true,
                  headerShadowVisible: false,
                }}
              />
            </Stack.Navigator>
          </NavigationContainer>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
registerRootComponent(Preview);
