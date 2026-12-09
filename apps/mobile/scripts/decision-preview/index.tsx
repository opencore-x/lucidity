import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Text, View } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { DecisionSetSchema } from '@lucidity/shared';
import { ChatSurface, HeaderTitle } from '../../components/native/lucidChat';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import { BAR_RESERVED, BAR_SAFE_AREA_OVERLAP, TAB_BAR_BOTTOM_PADDING } from '../../components/tabbar/barGeometry';
import { PILL_HEIGHT } from '../../components/tabbar/theme';
import { useComputerDraftStore } from '../../stores/computerDraftStore';
import { useDecisionStore } from '../../stores/decisionStore';
import type { AskMessage } from '../../hooks/useLucidAsk';

const Stack = createNativeStackNavigator();
const client = new QueryClient();
useComputerDraftStore.setState({ account: 'preview-account', hydrated: true, drafts: {} });
useDecisionStore.setState({ account: 'preview-account', hydrated: true });

const task = (n: number) => `01900000-0000-7000-8000-00000000000${n}`;
const set = DecisionSetSchema.parse({
  id: '01900000-0000-7000-8000-0000000000cc',
  title: 'Waiting on you',
  groups: [
    {
      id: 'yesno', title: 'Yes or no', choices: [{ id: 'no', label: 'No' }, { id: 'yes', label: 'Yes' }],
      items: [
        { id: 'grants', title: 'Should leaving an organization also remove project access?', suggested: 'yes',
          reason: 'Today, someone who was added to one project can still open it after they leave. Yes removes that too, and they would need a new invite.' },
        { id: 'page', title: 'Build a public project page?', reason: 'Copy public link gives a 404 today.', detail: 'No means removing the Public choice until a page exists.' },
      ],
    },
    {
      id: 'again', title: 'One question', choices: [{ id: 'show', label: 'Show that task' }, { id: 'reopen', label: 'Reopen completed' }],
      items: [{ id: 'again', title: 'What should "open again" do after you close a task sheet?', reason: 'It can show the same task, or mark a completed task as not done.' }],
    },
    {
      id: 'gaps', title: 'Built, with a gap', choices: [{ id: 'keep', label: 'Keep open' }, { id: 'close', label: 'Close task', effect: 'complete_task' }],
      items: [
        { id: 't272', title: '#272 Push notifications from Mac to phone', taskId: task(1), suggested: 'keep',
          reason: 'Coding alerts already reach your phone.', warning: 'The briefing-ready alert it also asks for is not wired.' },
        { id: 't402', title: '#402 Find a moved task by its old identifier', taskId: task(2), suggested: 'close', reason: 'The API lookup works.' },
      ],
    },
  ],
});

const origin = `http://127.0.0.1:${4381}`;
const fonts = Object.fromEntries(
  ['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map((weight) => [`DMSans_${weight}`, `${origin}/__preview/font/${weight}`])
);

function Chat({ navigation }: any) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const [messages, setMessages] = React.useState<AskMessage[]>([
    ...Array.from({ length: 6 }, (_, i): AskMessage => ({ id: `old-${i}`, role: 'user', state: 'done', text: `Earlier message ${i + 1}.` })),
    { id: 'cards', role: 'lucid', state: 'done', text: 'The merges are in. A few things need your call before I go further.', decisions: [set] },
  ]);
  React.useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: () => <HeaderTitle title="lucidity" subtitle="Card preview" scheme={colorScheme} /> });
  }, [colorScheme, navigation]);
  return (
    <View style={{ flex: 1 }}>
      <ChatSurface
        messages={messages}
        sending={false}
        emptyHint=""
        draftKey="decision-preview"
        dark={colorScheme === 'dark'}
        scheme={colorScheme}
        composerRole="code"
        onSubmit={(text) => setMessages((current) => [...current, { id: `sent-${current.length}`, role: 'user', state: 'done', text }])}
        topInset={insets.top + 44}
        bottomInset={BAR_RESERVED}
        placeholder="You are working in a worktree"
      />
      <View accessible accessibilityLabel="Preview bottom navigation" pointerEvents="none"
        style={{ position: 'absolute', left: 16, right: 16, height: PILL_HEIGHT, borderRadius: PILL_HEIGHT / 2, backgroundColor: '#222',
          bottom: Math.max(0, insets.bottom + TAB_BAR_BOTTOM_PADDING - BAR_SAFE_AREA_OVERLAP) }} />
    </View>
  );
}

function Preview() {
  const { colorScheme, setColorScheme } = useColorScheme();
  const [loaded, failure] = useFonts(fonts);
  React.useEffect(() => { setColorScheme('dark'); }, [setColorScheme]);
  React.useEffect(() => { if (loaded || failure) void SplashScreen.hideAsync(); }, [loaded, failure]);
  if (!loaded) return <Text>{failure?.message ?? 'Loading preview'}</Text>;
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={client}>
          <NavigationContainer theme={NAV_THEME[colorScheme]}>
            <Stack.Navigator>
              <Stack.Screen name="chat" component={Chat} options={{ headerTransparent: true, headerShadowVisible: false }} />
            </Stack.Navigator>
          </NavigationContainer>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
registerRootComponent(Preview);
