import * as React from 'react';
import { Button, NativeModules, Text, View } from 'react-native';
import { registerRootComponent } from 'expo';
import { useFonts } from 'expo-font';
import * as SplashScreen from 'expo-splash-screen';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { UsageSheet } from '../../components/usage/UsageSheet';
import { useUsageSheetStore } from '../../stores/usageSheetStore';
import { useColorScheme } from '../../hooks/useColorScheme';
import { useFixture, useComputerStore, presence } from './mocks';
const client = new QueryClient();
const origin = new URL(NativeModules.SourceCode.getConstants().scriptURL).origin;
const fonts = Object.fromEntries(['400Regular', '500Medium', '600SemiBold', '700Bold', '800ExtraBold'].map(weight => [`DMSans_${weight}`, `${origin}/__preview/font/${weight}`]));
function Preview() {
  const [loaded, error] = useFonts(fonts);
  const { colorScheme, setColorScheme } = useColorScheme();
  React.useEffect(() => { if (loaded || error) void SplashScreen.hideAsync(); }, [loaded, error]);
  const choose = (mode: string) => {
    if (mode !== 'offline') client.clear();
    useFixture.setState({ mode });
    useComputerStore.setState({ status: mode === 'offline' ? 'closed' : 'open', presence: {
      ...presence, runtime: presence.runtime ? { ...presence.runtime, providers: mode === 'fast-only'
        ? { claude: { auth: 'login_required', allowance: 'unknown' }, codex: { auth: 'login_required', allowance: 'unknown' } } : presence.runtime.providers } : null,
    } });
    useUsageSheetStore.getState().open();
  };
  if (!loaded) return <Text>{error?.message ?? 'Loading fonts…'}</Text>;
  return <View style={{ flex: 1, paddingTop: 80, backgroundColor: colorScheme === 'dark' ? '#111111' : '#FFFFFF' }}>
    <Text style={{ color: colorScheme === 'dark' ? 'white' : 'black', textAlign: 'center', fontSize: 24 }}>Usage preview</Text>
    {['live', 'loading', 'staggered', 'slow-provider', 'failed-provider', 'offline', 'unavailable', 'extra', 'fast-only'].map(mode => <Button key={mode} title={mode} onPress={() => choose(mode)} />)}
    <Button title="Switch account" onPress={() => {
      useFixture.setState({ account: 'other-preview', mode: 'offline' });
      useComputerStore.setState({ account: 'other-preview', status: 'closed' });
      useUsageSheetStore.getState().open();
    }} />
    <Button title="Change appearance" onPress={() => setColorScheme(colorScheme === 'dark' ? 'light' : 'dark')} />
    <UsageSheet />
  </View>;
}
registerRootComponent(() => <SafeAreaProvider><QueryClientProvider client={client}><Preview /></QueryClientProvider></SafeAreaProvider>);
