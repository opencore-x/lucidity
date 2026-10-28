import * as React from 'react';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { Button, Text, View } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { Host } from '@expo/ui/swift-ui';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { LucidComposer } from '../../components/native/LucidComposer';
import { GlobalModelSheet } from '../../components/native/GlobalModelSheet';
import { useDaemonConfigStore } from '../../stores/daemonConfigStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { FONT_ASSETS } from '../../lib/fonts';
import { config, useComputerStore } from './mocks';

const client = new QueryClient();
useDaemonConfigStore.setState({ config, hydrated: true });
function Preview() {
  const [loaded] = useFonts(FONT_ASSETS);
  const { colorScheme, setColorScheme } = useColorScheme();
  const [session, setSession] = React.useState<string>();
  const [workspace, setWorkspace] = React.useState<'a' | 'b' | 'main' | null>(null);
  const online = useComputerStore((s) => s.online);
  React.useEffect(() => {
    if (loaded) void SplashScreen.hideAsync();
  }, [loaded]);
  const choose = (provider: 'claude' | 'codex') => {
    setSession(undefined);
    Object.assign(config, { codeProvider: provider, codeModel: 'default', codeEffort: 'auto' });
    useDaemonConfigStore.setState({ config: { ...config } });
  };
  if (!loaded) return null;
  return (
    <View
      style={{
        flex: 1,
        paddingTop: 70,
        paddingBottom: 40,
        backgroundColor: colorScheme === 'dark' ? '#111111' : '#FFFFFF',
      }}>
      <View style={{ gap: 8, paddingHorizontal: 20 }}>
        <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black', fontSize: 28 }}>
          Code
        </Text>
        <Text style={{ color: '#8E8E93' }}>Synthetic composer check. No messages are sent.</Text>
        <Text style={{ color: '#8E8E93' }}>{workspace ? `Conversation: ${workspace}` : 'Global defaults'}</Text>
        <View style={{ flexDirection: 'row' }}>
          <Button title="Worktree A" onPress={() => setWorkspace('a')} />
          <Button title="Worktree B" onPress={() => setWorkspace('b')} />
          <Button title="Main checkout" onPress={() => setWorkspace('main')} />
        </View>
        <Button title="Global defaults" onPress={() => setWorkspace(null)} />
        <Button title="Use Codex" onPress={() => choose('codex')} />
        <Button title="Use Claude" onPress={() => choose('claude')} />
        <Button
          title={online ? 'Disconnect computer' : 'Reconnect computer'}
          onPress={() => useComputerStore.setState({ online: !online })}
        />
        <Button
          title="Switch account"
          onPress={() => useComputerStore.setState({ account: 'other-account', online: false })}
        />
        <Button
          title="Retain Claude session"
          onPress={() => {
            choose('codex');
            setSession(
              'lucidity-session:' +
                btoa(
                  JSON.stringify({
                    provider: 'claude',
                    id: 'example',
                    model: 'sonnet',
                    effort: 'high',
                  })
                )
            );
          }}
        />
        <Button
          title="Change appearance"
          onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')}
        />
      </View>
      <View style={{ flex: 1 }} />
      <Host style={{ height: 150 }} colorScheme={colorScheme} ignoreSafeArea="all">
        <LucidComposer
          role="code"
          placeholder="Ask Lucid to work on this repo"
          onSubmit={() => {}}
          commandSessionId={session}
          commandContext={workspace ? { repoId: 'preview-repo', mode: workspace === 'main' ? 'in-place' : 'worktree',
            ...(workspace !== 'main' ? { workerId: workspace === 'a' ? '01900000-0000-7000-8000-000000000001' : '01900000-0000-7000-8000-000000000002' } : {}) } : undefined}
        />
      </Host>
      <GlobalModelSheet />
    </View>
  );
}
registerRootComponent(() => (
  <SafeAreaProvider>
    <QueryClientProvider client={client}>
      <Preview />
    </QueryClientProvider>
  </SafeAreaProvider>
));
