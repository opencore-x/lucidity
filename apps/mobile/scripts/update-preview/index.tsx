import * as React from 'react';
import { registerRootComponent } from 'expo';
import * as SplashScreen from 'expo-splash-screen';
import { Appearance, Button, ScrollView, Text, View, useColorScheme } from 'react-native';
import { SafeAreaProvider, useSafeAreaInsets } from 'react-native-safe-area-context';
import { StatusBanner } from '../../components/native/StatusBanner';
import { PreviewUpdates } from './state';
import type { DaemonUpdateStatus } from '@lucidity/shared';

function Preview() {
  const scheme = useColorScheme() === 'dark' ? 'dark' : 'light', insets = useSafeAreaInsets();
  const [phase, setPhase] = React.useState<DaemonUpdateStatus['phase']>('downloading');
  const [connected, setConnected] = React.useState(true);
  const status = { protocol: 1 as const, installedVersion: '0.9.5', phase, required: true,
    ...(phase === 'blocked' ? { problem: 'manual_recovery' as const } : {}) };
  return <PreviewUpdates.Provider value={{ connection: 'online', lastStatus: status,
    remote: { type: 'update_state', protocol: 1, connected, computerId: 'preview', status: connected ? status : null, device: null } }}>
    <View onLayout={() => void SplashScreen.hideAsync()} style={{ flex: 1, backgroundColor: scheme === 'dark' ? '#171719' : '#f2f2f7', paddingTop: insets.top + 160 }}>
      <ScrollView>
      <Text style={{ color: scheme === 'dark' ? 'white' : 'black', textAlign: 'center', margin: 20 }}>Update banner fixture. AI daemon is offline.</Text>
      <Button title="Toggle appearance" onPress={() => Appearance.setColorScheme(scheme === 'dark' ? 'light' : 'dark')} />
      {(['downloading', 'waiting_for_work', 'restarting', 'verifying', 'blocked', 'rolled_back', 'current'] as const).map((value) =>
        <Button key={value} title={value} onPress={() => { setPhase(value); setConnected(true); }} />)}
      <Button title="Drop update connection" onPress={() => setConnected(false)} />
      </ScrollView>
      <StatusBanner state="daemonOffline" machine="Mac mini" topInset={insets.top + 44} onReconnect={() => setConnected(true)} colorScheme={scheme} />
    </View>
  </PreviewUpdates.Provider>;
}
function App() { return <SafeAreaProvider><Preview /></SafeAreaProvider>; }
registerRootComponent(App);
