import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Button, Text, View, Keyboard } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConversationOverviewSheet } from '../../components/code/ConversationOverviewSheet';
import { getOverviewHeaderOptions } from '../../components/code/overviewHeader';
import { ChatSwitchTransition } from '../../components/code/ChatSwitchTransition';
import { ChatSurface, HeaderTitle } from '../../components/native/lucidChat';
import { useColorScheme } from '../../hooks/useColorScheme';
import { NAV_THEME } from '../../lib/theme';
import type { ConversationOverview } from '@lucidity/shared';
import type { AskMessage } from '../../hooks/useLucidAsk';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
const fonts = Object.fromEntries(['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(weight =>
  [`DMSans_${weight}`, `http://127.0.0.1:4101/__preview/font/${weight}`]));
const overview: ConversationOverview = {
  title: 'Worktree experience', updatedAt: '2026-10-28T12:00:00Z',
  summary: 'Started with Aurora feedback, then improved the archive toast. Now shaping an overview that helps identify each worktree and follow changes in direction.',
  topics: [
    { title: 'Creation Aurora', summary: 'Added a distinct effect while a worktree is being created.', decisions: ['Keep the archive Aurora.'] },
    { title: 'Archive toast', summary: 'Give the toast more time and space above navigation.', decisions: ['Keep the current toast height.', 'Show it for eight seconds.'] },
    { title: 'Conversation summaries', summary: 'Use the top-right button to open a summary with a connected topic history.', decisions: ['Keep the worktree label in the header.', 'Keep the footer free for the composer.'] },
  ],
};
const longOverview: ConversationOverview = {
  ...overview,
  summary: 'Started with Aurora feedback and a distinct effect for worktree creation. The discussion then moved to the archive toast: preserve its height, leave more space above navigation, and keep the action available for longer. Next came an evolving overview to help identify worktrees and follow changes in direction. The worktree label stays in the header, and the top-right button opens a sheet with connected topics and expandable decisions. The latest refinement makes progress visible while AI updates the summary, keeping the previous version readable until the refreshed version is ready.',
};
const messages: AskMessage[] = [
  { id: '1', role: 'user', text: 'Keep the toast height, but give it more space above navigation.', state: 'done' },
  { id: '2', role: 'lucid', text: 'The toast keeps its height, stays for eight seconds, and has more clearance above navigation.', state: 'done' },
  { id: '3', role: 'user', text: 'Replace the plus with a button that opens the worktree overview.', state: 'done' },
];
function Menu({ navigation }: any) {
  const { colorScheme, setColorScheme } = useColorScheme();
  return <View style={{ flex: 1, justifyContent: 'center' }}>
    <Button title="Appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    {['Overview', 'Empty', 'Loading', 'Creating', 'Updating', 'Refresh completes', 'Failed', 'Offline'].map(state =>
      <Button key={state} title={state} onPress={() => navigation.navigate('chat', { state })} />)}
  </View>;
}
function Chat({ navigation, route }: any) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const [open, setOpen] = React.useState(false);
  const [retried, setRetried] = React.useState(false);
  const [refreshed, setRefreshed] = React.useState(false);
  const state = route.params.state;
  React.useEffect(() => {
    if (!open || state !== 'Refresh completes') return;
    const timer = setTimeout(() => setRefreshed(true), 10_000);
    return () => clearTimeout(timer);
  }, [open, state]);
  const updating = state === 'Updating' || (state === 'Refresh completes' && !refreshed);
  const currentOverview = ['Empty', 'Loading', 'Creating'].includes(state) ? undefined
    : updating ? longOverview : refreshed ? { ...overview, summary: 'The latest turn is now included in the summary.', updatedAt: new Date().toISOString() } : overview;
  React.useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: () => <HeaderTitle title="Lucidity" subtitle="Worktree 12" scheme={colorScheme} />,
      ...getOverviewHeaderOptions(() => { Keyboard.dismiss(); setOpen(true); }) });
  }, [navigation, colorScheme]);
  return <View style={{ flex: 1 }}>
    <ChatSwitchTransition scheme={colorScheme}>{onReady => <ChatSurface onReady={onReady} messages={messages} sending={false} emptyHint="Start a conversation" draftKey="overview-preview"
      dark={colorScheme === 'dark'} scheme={colorScheme} composerRole="code" onSubmit={() => {}}
      topInset={insets.top + 44} placeholder="Ask Lucid" />}</ChatSwitchTransition>
    <ConversationOverviewSheet visible={open} onClose={() => setOpen(false)} label="Worktree 12" repoLabel="opencore/lucidity"
      overview={currentOverview}
      status={state === 'Empty' ? 'empty' : updating || state === 'Creating' ? 'updating' : 'ready'}
      loading={state === 'Loading'}
      notice={state === 'Offline' ? 'Connect your computer to update the overview.' : state === 'Failed' && !retried ? 'Couldn’t update the overview.' : undefined}
      onRetry={state === 'Failed' ? () => setRetried(true) : undefined} />
  </View>;
}
function Preview() {
  const { colorScheme } = useColorScheme();
  const [loaded, failure] = useFonts(fonts);
  React.useEffect(() => { if (loaded || failure) void SplashScreen.hideAsync(); }, [loaded, failure]);
  if (!loaded) return <Text>{failure?.message ?? 'Loading preview'}</Text>;
  return <GestureHandlerRootView style={{ flex: 1 }}><SafeAreaProvider><QueryClientProvider client={client}>
    <BottomSheetModalProvider><NavigationContainer theme={NAV_THEME[colorScheme]}>
      <Stack.Navigator screenOptions={{ headerBackButtonDisplayMode: 'minimal' }}>
        <Stack.Screen name="menu" component={Menu} options={{ title: 'Overview preview' }} />
        <Stack.Screen name="chat" component={Chat} options={{ headerTransparent: true, headerShadowVisible: false }} />
      </Stack.Navigator>
    </NavigationContainer></BottomSheetModalProvider>
  </QueryClientProvider></SafeAreaProvider></GestureHandlerRootView>;
}
registerRootComponent(Preview);
