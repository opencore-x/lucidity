import { useState } from 'react';
import { Alert, Text, View } from 'react-native';
import { Host, Button, TextInput, useNativeState } from '@expo/ui';
import { Column } from '@expo/ui/jetpack-compose';
import { Monitor, Smartphone, Tablet } from 'lucide-react-native';
import type { AccountDevice } from '@lucidity/shared';
import { ListScreen } from './ListScreen';
import { useAccountDevices } from '@/hooks/useAccountDevices';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { removalMessage, deviceStatus } from './deviceSettingsText';

function Rename({ device, busy, save, cancel }: { device: AccountDevice; busy: boolean; save: (name: string) => void; cancel: () => void }) {
  const name = useNativeState(device.name);
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme} seedColor="#000000"><Column>
    <TextInput value={name} maxLength={120} placeholder="Device name" editable={!busy} textStyle={{ color: SURFACES[colorScheme].foreground, fontSize: 17 }} />
    <Button onPress={() => save(name.value)} disabled={busy} label={busy ? 'Saving…' : 'Save name'} />
    <Button onPress={cancel} disabled={busy} label="Cancel" variant="text" />
  </Column></Host>;
}
function Action({ title, disabled, onPress }: { title: string; disabled?: boolean; onPress: () => void }) {
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme} seedColor="#000000"><Button onPress={onPress} disabled={disabled} label={title} variant="text" /></Host>;
}
export default function DevicesScreen() {
  const state = useAccountDevices();
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme];
  const [edit, setEdit] = useState<AccountDevice>();
  const run = (action: Parameters<typeof state.act>[0]) => { void state.act(action).then(() => setEdit(undefined)).catch(() => {}); };
  const remove = (device: AccountDevice) => Alert.alert(`Remove ${device.name}?`, removalMessage(device), [
    { text: 'Cancel', style: 'cancel' }, { text: 'Remove device', style: 'destructive', onPress: () => run({ kind: 'remove', id: device.id }) },
  ]);
  return <ListScreen title="Devices">
    <Text style={{ color: s.muted }}>Devices stay listed when offline. Open Lucidity on each device to register it.</Text>
    <Action title="Refresh devices" disabled={state.busy} onPress={() => void state.refetch()} />
    {state.isPending && <Text style={{ color: s.foreground }}>Loading devices…</Text>}
    {(state.error || state.mutationError) && <Text accessibilityRole="alert" style={{ color: s.foreground }}>{state.mutationError || state.error?.message}</Text>}
    {!!state.data?.newDevices.length && <View><Text style={{ color: s.foreground }}>New device sign-in. Review the devices below and remove anything you don’t recognize.</Text><Action title="Mark as reviewed" disabled={state.busy} onPress={() => run({ kind: 'review' })} /></View>}
    {edit && <Rename key={edit.id} device={edit} busy={state.busy} save={name => run({ kind: 'rename', id: edit.id, name })} cancel={() => setEdit(undefined)} />}
    {(['computer', 'access'] as const).map(role => <View key={role} style={{ gap: 12 }}>
      <Text style={{ color: s.foreground, fontSize: 18, fontWeight: '600' }}>{role === 'computer' ? 'Agent computers' : 'Access devices'}</Text>
      <Text style={{ color: s.muted }}>{role === 'computer' ? 'Run your agents and hold your repositories.' : 'Use Lucidity and control your paired computer.'}</Text>
      {state.data?.devices.filter(device => device.role === role).map(device => {
        const Icon = device.kind === 'phone' ? Smartphone : device.kind === 'tablet' ? Tablet : Monitor;
        return <View key={device.id} style={{ backgroundColor: s.card, borderRadius: 16, padding: 16, gap: 8 }}>
          <View style={{ flexDirection: 'row', gap: 12 }}><Icon size={22} color={s.foreground} /><View style={{ flex: 1, gap: 5 }}>
            <Text style={{ color: s.foreground, fontSize: 17, fontWeight: '600' }}>{device.name}</Text>
            <Text style={{ color: s.muted }}>{deviceStatus(device)}</Text>
            <Text style={{ color: s.muted }}>Last seen {new Date(device.lastSeenAt).toLocaleString()}</Text>
            <Text style={{ color: s.muted }}>{device.appVersion || 'Version unknown'}</Text>
          </View></View>
          <Action title={`Rename ${device.name}`} disabled={state.busy} onPress={() => setEdit(device)} />
          <Action title={`Remove ${device.name}`} disabled={state.busy} onPress={() => remove(device)} />
        </View>;
      })}
    </View>)}
  </ListScreen>;
}
