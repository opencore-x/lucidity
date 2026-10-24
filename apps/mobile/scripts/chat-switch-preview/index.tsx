import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Button, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ChatSurface } from '../../components/native/lucidChat';
import { ChatSwitchTransition } from '../../components/code/ChatSwitchTransition';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import type { AskMessage } from '../../hooks/useLucidAsk';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
const fonts = Object.fromEntries(
  ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(
    (weight) => [
      `DMSans_${weight}`,
      `http://127.0.0.1:4251/__preview/font/${weight}`,
    ],
  ),
);
const messages: AskMessage[] = Array.from({ length: 120 }, (_, i) => ({
  id: `message-${i}`,
  role: i % 2 ? 'lucid' : 'user',
  state: 'done',
  text:
    i % 2
      ? 'I checked the repository and updated the conversation view.\n\nThe new layout keeps the latest response visible, preserves each workspace draft, and supports both appearances.\n\n```ts\nconst conversation = workspaces[selected];\nrender(conversation.messages);\n```'
      : `Review the conversation switch, step ${Math.floor(i / 2) + 1}.`,
}));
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
      <Button
        title="Long conversation"
        onPress={() => navigation.navigate('chat', { slow: false })}
      />
      <Button
        title="Slow layout preview"
        onPress={() => navigation.navigate('chat', { slow: true })}
      />
    </View>
  );
}
function Chat({ route, navigation }: any) {
  const { colorScheme } = useColorScheme();
  const [session, setSession] = React.useState(0);
  React.useLayoutEffect(() => {
    navigation.setOptions({
      title: session % 2 ? 'Worktree' : 'Repository',
      headerRight: () => (
        <Button
          title="Switch"
          onPress={() => setSession((value) => value + 1)}
        />
      ),
    });
  }, [navigation, session]);
  return (
    <ChatSwitchTransition key={session} scheme={colorScheme}>
      {(onReady) => (
        <PreviewTranscript
          session={session}
          slow={route.params.slow}
          onReady={onReady}
        />
      )}
    </ChatSwitchTransition>
  );
}
function PreviewTranscript({
  session,
  slow,
  onReady,
}: {
  session: number;
  slow: boolean;
  onReady: () => void;
}) {
  const { colorScheme } = useColorScheme();
  const timer = React.useRef<ReturnType<typeof setTimeout> | null>(null);
  React.useEffect(
    () => () => {
      if (timer.current) clearTimeout(timer.current);
    },
    [],
  );
  const ready = React.useCallback(() => {
    if (!slow) onReady();
    else if (!timer.current) timer.current = setTimeout(onReady, 3000);
  }, [onReady, slow]);
  return (
    <ChatSurface
      draftKey={`preview-${session % 2}`}
      messages={session % 3 === 2 ? [] : messages}
      emptyHint="Start a conversation"
      sending={false}
      dark={colorScheme === 'dark'}
      scheme={colorScheme}
      placeholder="Ask Lucid"
      onSubmit={() => {}}
      composerRole="code"
      onReady={ready}
    />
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
    <GestureHandlerRootView>
      <SafeAreaProvider>
        <QueryClientProvider client={client}>
          <NavigationContainer theme={NAV_THEME[colorScheme]}>
            <Stack.Navigator
              screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}
            >
              <Stack.Screen
                name="menu"
                component={Menu}
                options={{ title: 'Chat switch preview' }}
              />
              <Stack.Screen name="chat" component={Chat} />
            </Stack.Navigator>
          </NavigationContainer>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
registerRootComponent(Preview);
