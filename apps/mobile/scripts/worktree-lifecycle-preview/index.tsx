import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { useFonts } from 'expo-font';
import { Pressable, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Host } from '@expo/ui/swift-ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useWorktrees } from '../../hooks/useWorktrees';
import { useColorScheme } from '../../hooks/useColorScheme';
import { worktreeActivity } from '../../lib/worktree-sync';
import { StatusBanner } from '../../components/native/StatusBanner';
import { ChatGlow } from '../../components/native/ChatGlow';
import { WorkspaceMenu } from '../../components/native/WorkspaceMenu';
import { Toast } from '../../components/Toast';
import { emit, reset } from './mocks';
const client = new QueryClient();
const fonts = Object.fromEntries(['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(weight =>
  [`DMSans_${weight}`, `http://127.0.0.1:4431/__preview/font/${weight}`]));
// Fixture controls stay compact so accessibility sizing exercises the production surfaces.
function Button({ title, onPress }: { title: string; onPress: () => void }) {
  return <Pressable accessibilityRole="button" onPress={onPress} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
    <Text allowFontScaling={false} style={{ color: '#0088ff', fontSize: 16, textAlign: 'center' }}>{title}</Text>
  </Pressable>;
}
function Preview() {
  const [loaded] = useFonts(fonts);
  const [controlsHeight, setControlsHeight] = React.useState(0);
  const worktrees = useWorktrees();
  const { colorScheme, setColorScheme } = useColorScheme();
  const workers = Object.values(worktrees.state.workers);
  const visible = workers.filter(w => !w.archived);
  const current = workers[0];
  React.useEffect(() => { if (loaded) void SplashScreen.hideAsync(); }, [loaded]);
  if (!loaded) return null;
  return <View style={{ flex: 1, paddingTop: 70, backgroundColor: colorScheme === 'dark' ? '#111' : '#fff' }}>
    <View onLayout={event => setControlsHeight(event.nativeEvent.layout.height)}>
    <Text allowFontScaling={false} style={{ color: colorScheme === 'dark' ? '#fff' : '#000', textAlign: 'center' }}>Worktree lifecycle preview · Active {visible.length}</Text>
    <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
      <Button title="Theme" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
      <Button title="Reset" onPress={reset} />
      <Button title="Waiting" onPress={() => emit('waiting')} />
    </View>
    <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
      <Button title="Archiving" onPress={() => emit('running')} />
      <Button title="Archived" onPress={() => emit('done')} />
      <Button title="Failure" onPress={() => emit('failed')} />
    </View>
    <View style={{ flexDirection: 'row', justifyContent: 'space-around' }}>
      <Button title="Deleting" onPress={() => emit('running', 'delete')} />
      <Button title="Deleted" onPress={() => emit('done', 'delete')} />
      <Button title="Blocked" onPress={() => emit('blocked', 'delete')} />
    </View>
    <Button title="Missed delete then refresh" onPress={() => { emit('done', 'delete', false); void worktrees.refreshWorkers(); }} />
    <Button title="Finish + archive" onPress={() => {
      if (current) worktrees.sendToWorker('preview', current.workerId, 'Archive when finished');
    }} />
    </View>
    <Text allowFontScaling={false} style={{ padding: 24, marginTop: 85, color: colorScheme === 'dark' ? '#fff' : '#000' }}>
      Production useWorktrees, banner, toast and FAB. Synthetic computer only.{ '\n\n' }
      {current?.messages.findLast(m => m.role === 'notice')?.text}{'\n'}
      {current?.messages.findLast(m => m.role === 'lucid')?.text}
    </Text>
    <ChatGlow active={current?.lifecycle?.state === 'running'} scheme={colorScheme} variant="archive" />
    <StatusBanner state="healthy" activityLabel={worktreeActivity(current?.lifecycle)} machine="Preview Mac" topInset={70 + controlsHeight} onReconnect={() => {}} colorScheme={colorScheme} />
    <View style={{ position: 'absolute', bottom: 175, right: 22 }}>
      <Host matchContents colorScheme={colorScheme}><WorkspaceMenu repoId="preview" repoLabel="Lucidity" selectedWorker={null}
        workers={visible} repos={[]} attention={[]} scrim="#33333330" onMain={() => {}} onWorker={() => {}} onNewWorker={() => {}}
        onRepo={() => {}} onChooseRepo={() => {}} /></Host>
    </View>
    <Toast />
  </View>;
}
registerRootComponent(() => <SafeAreaProvider><QueryClientProvider client={client}><Preview /></QueryClientProvider></SafeAreaProvider>);
