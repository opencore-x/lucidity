import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Button, Text, View, Keyboard, NativeModules } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { BottomSheetModalProvider } from '@gorhom/bottom-sheet';
import { NavigationContainer } from 'expo-router/react-navigation';
import { createNativeStackNavigator } from 'expo-router/build/react-navigation/native-stack';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ConversationSources } from '../../components/code/ConversationSources';
import { RecallSource } from '../../components/code/RecallSource';
import { MemoryPanel } from '../../components/code/MemoryPanel';
import { ConversationOverviewSheet } from '../../components/code/ConversationOverviewSheet';
import { getOverviewHeaderOptions } from '../../components/code/overviewHeader';
import { ChatSwitchTransition } from '../../components/code/ChatSwitchTransition';
import { WorkspaceMenu } from '../../components/native/WorkspaceMenu';
import { SessionActionsMenu } from '../../components/native/SessionActionsMenu';
import { ChatSurface, HeaderTitle } from '../../components/native/lucidChat';
import { useColorScheme } from '../../hooks/useColorScheme';
import { useComputerDraftStore } from '../../stores/computerDraftStore';
import { NAV_THEME } from '../../lib/theme';
import type { ConversationOverview, ConversationSource, MemoryRecord } from '@lucidity/shared';
import type { AskMessage } from '../../hooks/useLucidAsk';
const Stack = createNativeStackNavigator();
const client = new QueryClient();
// Keep fixture drafts in memory, separate from every signed-in account.
useComputerDraftStore.setState({ account: 'queue-preview', hydrated: true, drafts: {},
  put: (key, draft) => useComputerDraftStore.setState(s => ({ drafts: { ...s.drafts, [key]: draft } })) });
const origin = new URL(NativeModules.SourceCode.getConstants().scriptURL).origin;
const fonts = Object.fromEntries(['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(weight =>
  [`DMSans_${weight}`, `${origin}/__preview/font/${weight}`]));
const source = (messageId: string): ConversationSource => ({ version: 1, conversationId: 'preview',
  kind: messageId === '2' ? 'reply' : 'prompt', messageId, revision: 'a'.repeat(64) });
const overview: ConversationOverview = {
  sourceVersion: 1,
  title: 'Worktree experience', updatedAt: '2026-10-28T12:00:00Z',
  summary: 'Started with Aurora feedback, then improved the archive toast. Now shaping an overview that helps identify each worktree and follow changes in direction.',
  topics: [
    { title: 'Creation Aurora', summary: 'Added a distinct effect while a worktree is being created.', decisions: ['Keep the archive Aurora.'] },
    { id: 'archive', sources: [source('1'), source('2')], decisionSources: [[source('1')], [source('1')]], decisionCompletionSources: [[], [source('2')]], title: 'Archive toast', summary: 'Give the toast more time and space above navigation.', decisions: ['Keep the current toast height.', 'Show it for eight seconds.'] },
    { id: 'summaries', sources: [source('3')], decisionSources: [[source('3')], [source('3')]], title: 'Conversation summaries', summary: 'Use the top-right button to open a summary with a connected topic history.', decisions: ['Keep the worktree label in the header.', 'Keep the footer free for the composer.'] },
  ],
};
const longOverview: ConversationOverview = {
  ...overview,
  summary: 'Started with Aurora feedback and a distinct effect for worktree creation. The discussion then moved to the archive toast: preserve its height, leave more space above navigation, and keep the action available for longer. Next came an evolving overview to help identify worktrees and follow changes in direction. The worktree label stays in the header, and the top-right button opens a sheet with connected topics and expandable decisions. The latest refinement makes progress visible while AI updates the summary, keeping the previous version readable until the refreshed version is ready.',
};
const messages: AskMessage[] = [
  { id: '1', role: 'user', text: 'Keep the toast height, give it more space above navigation, and show it for eight seconds.', state: 'done' },
  { id: '2', role: 'lucid', text: 'The toast keeps its height, stays for eight seconds, and has more clearance above navigation.', state: 'done' },
  { id: '3', role: 'user', text: 'Replace the plus with a button that opens the worktree overview. Keep the worktree label in the header and the footer free for the composer.', state: 'done' },
];
function Menu({ navigation }: any) {
  const { colorScheme, setColorScheme } = useColorScheme();
  return <View style={{ flex: 1, justifyContent: 'center' }}>
    <Button title="Appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    <Button title="Recall source" onPress={() => navigation.navigate('recall')} />
    <Button title="Memory controls" onPress={() => navigation.navigate('memory')} />
    {['Queue', 'Overview', 'Empty', 'Loading', 'Creating', 'Updating', 'Refresh completes', 'Failed', 'Offline', 'Missing source', 'Changed source', 'Legacy'].map(state =>
      <Button key={state} title={state} onPress={() => navigation.navigate('chat', { state })} />)}
  </View>;
}
function RecallPreview() {
  const [more, setMore] = React.useState(false);
  const [changed, setChanged] = React.useState(false);
  return <RecallSource pages={changed ? [{ status: 'changed', message: 'This source changed. Search again for its current revision.' }] : [{ status: 'available',
    document: { id: 'fixture', revision: 'one', kind: 'message', authority: 'original', title: 'Architecture discussion', location: {}, recordedAt: '2026-10-28T12:00:00Z',
      text: 'Keep Lucidity’s architecture and borrow useful ideas from Pi Durable.' + (more ? '\n\nThis synthetic source demonstrates reading the remaining original message.' : '') } }]}
    onMore={!more && !changed ? () => setMore(true) : undefined} onRetry={() => setChanged(true)} />;
}
function MemoryPreview() {
  const [records, setRecords] = React.useState<MemoryRecord[]>([{ id: 'fixture', key: 'Working hours', text: 'Prefers mornings.',
    version: 1, state: 'active', certainty: 'explicit', provenance: 'user', sources: [], history: [],
    createdAt: '2026-10-28T12:00:00Z', updatedAt: '2026-10-28T12:00:00Z', evidenceStatus: 'unknown' }]);
  return <MemoryPanel memories={records} onCommand={async command => {
    if (command.action === 'forget') setRecords(rows => rows.filter(r => r.id !== command.id));
    if (command.action === 'correct') setRecords(rows => rows.map(r => r.id !== command.id ? r : { ...r, text: command.text, version: r.version + 1,
      history: [...r.history, { version: r.version, text: r.text, certainty: r.certainty, sources: r.sources, at: r.updatedAt }] }));
    if (command.action === 'remember') setRecords(rows => [...rows, { id: command.operationId, key: command.key, text: command.text,
      certainty: 'explicit', provenance: 'user', state: 'active', sources: [], history: [], version: 1,
      createdAt: '2026-10-28T12:00:00Z', updatedAt: '2026-10-28T12:00:00Z' }]);
  }} />;
}
function Chat({ navigation, route }: any) {
  const { colorScheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const [selectedWorker, setSelectedWorker] = React.useState<string | null>('preview-worker');
  const [action, setAction] = React.useState('');
  const workspaceLabel = selectedWorker ? 'Worktree 12' : 'Main';
  const [open, setOpen] = React.useState(false);
  const [retried, setRetried] = React.useState(false);
  const [refreshed, setRefreshed] = React.useState(false);
  const state = route.params.state;
  const [queue, setQueue] = React.useState<AskMessage[]>(state === 'Queue' ? [
    { id: 'running', role: 'lucid', text: 'Working on the current request.', state: 'streaming' },
    { id: 'queued-one-user', role: 'user', text: 'Check the full worktree name and the summary button.' },
    { id: 'queued-one', role: 'lucid', text: '', state: 'queued' },
    { id: 'queued-two-user', role: 'user', text: 'Add dividers between the queued issues.' },
    { id: 'queued-two', role: 'lucid', text: '', state: 'queued' },
    { id: 'queued-held-user', role: 'user', text: 'Continue after reviewing the interrupted turn.' },
    { id: 'queued-held', role: 'lucid', text: '', state: 'queued', blockedBy: 'interrupted' },
  ] : []);
  const removeQueued = async (id: string) => {
    await new Promise(resolve => setTimeout(resolve, 400));
    setQueue(items => items.filter(item => item.id !== id && item.id !== `${id}-user`));
  };
  React.useEffect(() => {
    if (!open || state !== 'Refresh completes') return;
    const timer = setTimeout(() => setRefreshed(true), 10_000);
    return () => clearTimeout(timer);
  }, [open, state]);
  const updating = state === 'Updating' || (state === 'Refresh completes' && !refreshed);
  const currentOverview = ['Empty', 'Loading', 'Creating'].includes(state) ? undefined
    : updating ? longOverview : refreshed ? { ...overview, summary: 'The latest turn is now included in the summary.', updatedAt: new Date().toISOString() } : overview;
  React.useLayoutEffect(() => {
    navigation.setOptions({ headerTitle: () => <HeaderTitle title="Lucidity" subtitle={workspaceLabel} scheme={colorScheme} />,
      ...getOverviewHeaderOptions(() => { Keyboard.dismiss(); setOpen(true); }) });
  }, [navigation, colorScheme, workspaceLabel]);
  return <View style={{ flex: 1 }}>
    <ChatSwitchTransition scheme={colorScheme}>{onReady => <ChatSurface onReady={onReady} messages={[...messages, ...queue, ...(action ? [{ id: 'action', role: 'notice' as const, text: action, state: 'done' as const }] : [])]} sending={state === 'Queue'} emptyHint="Start a conversation" draftKey="overview-preview"
      dark={colorScheme === 'dark'} scheme={colorScheme} composerRole="code" onSubmit={() => {}}
      topInset={insets.top + 44} placeholder="Ask Lucid"
      onDropQueued={state === 'Queue' ? removeQueued : undefined}
      onSteerQueued={state === 'Queue' ? async id => { await removeQueued(id); setAction(`Sent ${id} to current turn`); } : undefined}
      fab={<>
        <WorkspaceMenu repoId="preview" repoLabel="Lucidity" selectedWorker={selectedWorker}
          workers={[{ workerId: 'preview-worker', repoId: 'preview', computerId: 'fixture', title: 'Worktree 12',
            brief: '', status: 'review', messages: [], overview }]}
          repos={[]} attention={[]} onMain={() => setSelectedWorker(null)} onWorker={setSelectedWorker}
          onNewWorker={() => setAction('New worktree selected')} onRepo={() => {}} onChooseRepo={() => setAction('Choose repo selected')} />
        <SessionActionsMenu githubMarkUri={null} prMarkUri={null} onShare={() => setAction('Share selected')}
          onSettings={() => setAction('Repo settings selected')} />
      </>} />}</ChatSwitchTransition>
    <ConversationOverviewSheet visible={open} onClose={() => setOpen(false)} label={workspaceLabel} repoLabel="opencore/lucidity"
      overview={state === 'Legacy' ? { ...overview, sourceVersion: undefined,
        topics: overview.topics.map(({ id: _id, sources: _sources, decisionSources: _decisions, ...topic }) => topic) } : currentOverview}
      onOpenSources={sources => { setOpen(false); navigation.navigate('sources', { sources, state }); }}
      status={state === 'Empty' ? 'empty' : updating || state === 'Creating' ? 'updating' : 'ready'}
      loading={state === 'Loading'}
      notice={state === 'Offline' ? 'Connect your computer to update the overview.' : state === 'Failed' && !retried ? 'Couldn’t update the overview.' : undefined}
      onRetry={state === 'Failed' ? () => setRetried(true) : undefined} />
  </View>;
}
function Sources({ route }: any) {
  const state = route.params.state;
  return <ConversationSources messages={route.params.sources.map((ref: ConversationSource) => {
    if (state === 'Missing source') return { data: { status: 'unavailable', message: 'This original message is no longer available in this conversation.' } };
    if (state === 'Changed source') return { data: { status: 'changed', message: 'This message changed after the summary was written. Refresh the overview to read its current source.' } };
    const message = messages.find(m => m.id === ref.messageId)!;
    return { data: { status: 'available', source: ref, role: message.role === 'user' ? 'user' : 'assistant', text: message.text } };
  })} />;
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
        <Stack.Screen name="sources" component={Sources} options={{ title: 'Original messages' }} />
        <Stack.Screen name="recall" component={RecallPreview} options={{ title: 'Source' }} />
        <Stack.Screen name="memory" component={MemoryPreview} options={{ title: 'Memory' }} />
        <Stack.Screen name="chat" component={Chat} options={{ headerTransparent: true, headerShadowVisible: false }} />
      </Stack.Navigator>
    </NavigationContainer></BottomSheetModalProvider>
  </QueryClientProvider></SafeAreaProvider></GestureHandlerRootView>;
}
registerRootComponent(Preview);
