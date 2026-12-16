import { useState } from 'react';
import { Alert, Pressable, Text, View } from 'react-native';
import { Host, Button, TextInput, useNativeState } from '@expo/ui';
import { Column, Text as NativeText } from '@expo/ui/jetpack-compose';
import { ChevronDown, ChevronRight, Monitor, Smartphone, Tablet } from 'lucide-react-native';
import { groupAccountDevices, type AccountDevice } from '@lucidity/shared';
import { HeaderGlassButton } from './HeaderGlassButton';
import { ListScreen } from './ListScreen';
import { useAccountDevices } from '@/hooks/useAccountDevices';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';
import { hslToHex, THEME } from '@/lib/theme';
import { removalMessage, deviceStatus, groupStatus } from './deviceSettingsText';

function Rename({ device, busy, save, cancel }: { device: AccountDevice; busy: boolean; save: (name: string) => void; cancel: () => void }) {
  const name = useNativeState(device.name);
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme} seedColor="#000000"><Column>
    <TextInput value={name} maxLength={120} placeholder="Device name" editable={!busy} textStyle={{ color: SURFACES[colorScheme].foreground, fontSize: 17 }} />
    <Button onPress={() => save(name.value)} disabled={busy} label={busy ? 'Saving…' : 'Save name'} />
    <Button onPress={cancel} disabled={busy} label="Cancel" variant="text" />
  </Column></Host>;
}
function Action({ title, disabled, onPress, destructive = false }: { title: string; disabled?: boolean; onPress: () => void; destructive?: boolean }) {
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme} seedColor="#000000"><Button onPress={onPress} disabled={disabled} label={title} variant="text">
    <NativeText color={destructive ? hslToHex(THEME[colorScheme].destructive) : SURFACES[colorScheme].foreground}>{title}</NativeText>
  </Button></Host>;
}
export default function DevicesScreen() {
  const state = useAccountDevices();
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme];
  const [edit, setEdit] = useState<AccountDevice>();
  const [expanded, setExpanded] = useState<string>();
  const [expandedGroup, setExpandedGroup] = useState<string>();
  const run = (action: Parameters<typeof state.act>[0]) => { void state.act(action).then(() => setEdit(undefined)).catch(() => {}); };
  const remove = (device: AccountDevice) => Alert.alert(`Remove ${device.name}?`, removalMessage(device), [
    { text: 'Cancel', style: 'cancel' }, { text: 'Remove device', style: 'destructive', onPress: () => run({ kind: 'remove', id: device.id }) },
  ]);
  const deviceRow = (device: AccountDevice, index: number, sharedId = false, inGroup = false) => {
    const Icon = device.kind === 'phone' ? Smartphone : device.kind === 'tablet' ? Tablet : Monitor;
    const open = expanded === device.id;
    const status = [inGroup && (device.role === 'computer' ? 'Agent computer' : 'App sign-in'), deviceStatus(device)].filter(Boolean).join(' · ');
    const Chevron = open ? ChevronDown : ChevronRight;
    return <View key={device.id} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: s.separator }}>
      <Pressable onPress={() => setExpanded(open ? undefined : device.id)} accessibilityRole="button"
        accessibilityLabel={`${device.name}, ${status}${state.data?.newDevices.includes(device.id) ? ', New sign-in' : ''}`} accessibilityHint="Show device details and actions"
        accessibilityState={{ expanded: open }} android_ripple={{ color: s.separator }}
        style={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14, minHeight: 76 }}>
        <Icon size={24} color={s.muted} />
        <View style={{ flex: 1, gap: 4 }}>
          <Text style={{ color: s.foreground, fontSize: 17, fontWeight: '600' }}>{device.name}</Text>
          <Text style={{ color: s.muted, fontSize: 13 }}>{status}</Text>
          {sharedId && <Text style={{ color: s.muted, fontSize: 13 }}>Shared installation ID · Review this sign-in</Text>}
          {state.data?.newDevices.includes(device.id) && <Text style={{ color: s.foreground, fontSize: 13, fontWeight: '600' }}>New sign-in</Text>}
        </View>
        <Chevron size={18} color={s.muted} />
      </Pressable>
      {open && <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 12 }}>
        {inGroup && <Text style={{ color: s.muted }}>Signed in {new Date(device.signedInAt ?? device.createdAt).toLocaleString()}</Text>}
        <View style={{ gap: 4 }}><Text style={{ color: s.muted, fontSize: 13 }}>Last seen</Text>
          <Text style={{ color: s.foreground }}>{new Date(device.lastSeenAt).toLocaleString()}</Text></View>
        <View style={{ gap: 4 }}><Text style={{ color: s.muted, fontSize: 13 }}>Version</Text>
          <Text selectable style={{ color: s.foreground }}>{device.appVersion || 'Not reported'}</Text></View>
        {edit?.id === device.id ? <Rename key={device.id} device={device} busy={state.busy}
          save={name => run({ kind: 'rename', id: device.id, name })} cancel={() => setEdit(undefined)} /> :
          <Action title={`Rename ${device.name}`} disabled={state.busy} onPress={() => setEdit(device)} />}
        <Action destructive title={`Remove ${device.name}`} disabled={state.busy} onPress={() => remove(device)} />
      </View>}
    </View>;
  };
  const groups = state.data ? groupAccountDevices(state.data) : [];
  return <ListScreen title="Devices" headerRight={() => <HeaderGlassButton systemImage="arrow.clockwise"
    accessibilityLabel={state.isFetching ? 'Refreshing devices' : 'Refresh devices'} loading={state.isFetching}
    disabled={state.busy} onPress={() => { if (!state.isFetching && !state.busy) void state.refetch(); }} />}>
    {state.isPending && <Text accessibilityRole="text" style={{ color: s.muted }}>Loading devices…</Text>}
    {(state.error || state.mutationError) && <View style={{ backgroundColor: s.card, borderRadius: 16, padding: 16, gap: 8 }}>
      <Text accessibilityRole="alert" style={{ color: s.foreground, fontWeight: '600' }}>Couldn’t update devices</Text>
      <Text style={{ color: s.muted }}>{state.mutationError || state.error?.message}</Text>
      {state.error && <Action title={state.isFetching ? 'Retrying…' : 'Try again'} disabled={state.isFetching || state.busy} onPress={() => void state.refetch()} />}
    </View>}
    {!!state.data?.newDevices.length && <View style={{ backgroundColor: s.card, borderRadius: 16, padding: 16, gap: 8 }}>
      <Text style={{ color: s.foreground, fontSize: 16, fontWeight: '600' }}>New device sign-in</Text>
      <Text style={{ color: s.muted }}>Review the devices below. Remove any you don’t recognize.</Text>
      <Action title="Mark as reviewed" disabled={state.busy} onPress={() => run({ kind: 'review' })} />
    </View>}
    {state.data && (['computer', 'access'] as const).map(role => <View key={role} style={{ gap: 10 }}>
      <Text accessibilityRole="header" style={{ color: s.muted, fontSize: 14, fontWeight: '600', paddingHorizontal: 4 }}>
        {role === 'computer' ? 'Agent computers' : 'Access devices'}
      </Text>
      <View style={{ backgroundColor: s.card, borderRadius: 16, overflow: 'hidden' }}>
        {groups.filter(group => group.role === role).map((group, index) => {
          if (group.devices.length === 1) return deviceRow(group.primary, index, group.sharedInstallationId);
          const open = expandedGroup === group.id;
          const Chevron = open ? ChevronDown : ChevronRight;
          const status = groupStatus(group);
          const Icon = group.primary.kind === 'phone' ? Smartphone : group.primary.kind === 'tablet' ? Tablet : Monitor;
          return <View key={group.id} style={{ borderTopWidth: index ? 1 : 0, borderTopColor: s.separator }}>
            <Pressable accessibilityRole="button" accessibilityLabel={`${group.primary.name}, ${status}`}
              accessibilityState={{ expanded: open }} onPress={() => setExpandedGroup(open ? undefined : group.id)}
              android_ripple={{ color: s.separator }}
              style={{ flexDirection: 'row', alignItems: 'center', padding: 16, gap: 14, minHeight: 76 }}>
              <Icon size={24} color={s.muted} />
              <View style={{ flex: 1, gap: 4 }}>
                <Text style={{ color: s.foreground, fontSize: 17, fontWeight: '600' }}>{group.primary.name}</Text>
                <Text style={{ color: s.muted, fontSize: 13 }}>{status}</Text>
              </View>
              <Chevron size={18} color={s.muted} />
            </Pressable>
            {open && <View style={{ marginLeft: 16, borderLeftWidth: 1, borderLeftColor: s.separator }}>
              {group.devices.map((device, index) => deviceRow(device, index, false, true))}
            </View>}
          </View>;
        })}
        {state.data && !groups.some(group => group.role === role) && <Text style={{ color: s.muted, padding: 16 }}>
          {role === 'computer' ? 'No agent computers paired.' : 'No access devices registered.'}
        </Text>}
      </View>
      <Text style={{ color: s.muted, fontSize: 13, paddingHorizontal: 4 }}>
        {role === 'computer' ? 'Run agents and keep your repositories here.' : 'Use Lucidity and control your agents. Offline devices stay listed. Open Lucidity on a device to register it.'}
      </Text>
    </View>)}
  </ListScreen>;
}
