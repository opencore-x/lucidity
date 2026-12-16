import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, DisclosureGroup, HStack, Image, Section, Text, TextField, VStack, useNativeState } from '@expo/ui/swift-ui';
import { groupAccountDevices, type AccountDevice } from '@lucidity/shared';
import { ListScreen, underTitle } from './ListScreen';
import { HeaderGlassButton } from './HeaderGlassButton';
import { ListBottomInset } from './ListBottomInset';
import { useAccountDevices } from '@/hooks/useAccountDevices';
import { accessibilityLabel, buttonStyle, disabled, font, foregroundStyle, frame, padding } from '@/lib/ui/modifiers';
import { removalMessage, deviceStatus, groupStatus } from './deviceSettingsText';

function DeviceLabel({ device, status, note, role }: { device: AccountDevice; status: string; note?: string; role?: string }) {
  return <HStack spacing={14} modifiers={[padding({ vertical: 6 })]}>
    <Image systemName={device.kind === 'phone' ? 'iphone' : device.kind === 'tablet' ? 'ipad' : 'desktopcomputer'} size={22}
      modifiers={[foregroundStyle('secondary'), frame({ width: 28 })]} />
    <VStack alignment="leading" spacing={4} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
      <Text modifiers={[font({ size: 17, weight: 'semibold' }), foregroundStyle('primary')]}>{device.name}</Text>
      <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{[role, status].filter(Boolean).join(' · ')}</Text>
      {note ? <Text modifiers={[font({ size: 13 }), foregroundStyle('primary')]}>{note}</Text> : null}
    </VStack>
  </HStack>;
}

function Rename({ device, busy, save, cancel }: { device: AccountDevice; busy: boolean; save: (name: string) => void; cancel: () => void }) {
  const name = useNativeState(device.name);
  return <VStack alignment="leading" spacing={12}>
    <TextField text={name} maxLength={120} placeholder="Device name" modifiers={[accessibilityLabel('Device name'), disabled(busy)]} />
    <Button onPress={() => save(name.get())} modifiers={[buttonStyle('borderless'), disabled(busy)]}><Text>{busy ? 'Saving…' : 'Save name'}</Text></Button>
    <Button onPress={cancel} modifiers={[buttonStyle('borderless'), disabled(busy)]}><Text>Cancel</Text></Button>
  </VStack>;
}
export default function DevicesScreen() {
  const state = useAccountDevices();
  const [edit, setEdit] = useState<AccountDevice>();
  const run = (action: Parameters<typeof state.act>[0]) => { void state.act(action).then(() => setEdit(undefined)).catch(() => {}); };
  const remove = (device: AccountDevice) => Alert.alert(`Remove ${device.name}?`, removalMessage(device), [
    { text: 'Cancel', style: 'cancel' }, { text: 'Remove device', style: 'destructive', onPress: () => run({ kind: 'remove', id: device.id }) },
  ]);
  const hasNotice = state.isPending || !!state.error || !!state.mutationError || !!state.data?.newDevices.length;
  const deviceRow = (device: AccountDevice, sharedId = false, inGroup = false) => <DisclosureGroup key={device.id}>
    <DisclosureGroup.Label>
      <DeviceLabel device={device} status={deviceStatus(device)}
        note={[state.data?.newDevices.includes(device.id) && 'New sign-in', sharedId && 'Shared installation ID · Review this sign-in'].filter(Boolean).join(' · ')}
        role={inGroup ? (device.role === 'computer' ? 'Agent computer' : 'App sign-in') : undefined} />
    </DisclosureGroup.Label>
    {inGroup && <Text modifiers={[foregroundStyle('secondary')]}>
      Signed in {new Date(device.signedInAt ?? device.createdAt).toLocaleString()}
    </Text>}
    <VStack alignment="leading" spacing={4}>
      <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>Last seen</Text>
      <Text>{new Date(device.lastSeenAt).toLocaleString()}</Text>
    </VStack>
    <VStack alignment="leading" spacing={4}>
      <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>Version</Text>
      <Text>{device.appVersion || 'Not reported'}</Text>
    </VStack>
    {edit?.id === device.id ? <Rename key={device.id} device={device} busy={state.busy}
      save={name => run({ kind: 'rename', id: device.id, name })} cancel={() => setEdit(undefined)} /> :
      <Button onPress={() => setEdit(device)} modifiers={[disabled(state.busy), accessibilityLabel(`Rename ${device.name}`)]}><Text>Rename</Text></Button>}
    <Button role="destructive" onPress={() => remove(device)} modifiers={[disabled(state.busy), accessibilityLabel(`Remove ${device.name}`)]}><Text>Remove device</Text></Button>
      </DisclosureGroup>;
  const groups = state.data ? groupAccountDevices(state.data) : [];
  return <ListScreen title="Devices" headerRight={() => <HeaderGlassButton systemImage="arrow.clockwise"
    accessibilityLabel={state.isFetching ? 'Refreshing devices' : 'Refresh devices'} loading={state.isFetching}
    disabled={state.busy} onPress={() => { if (!state.isFetching && !state.busy) void state.refetch(); }} />}>
    {hasNotice && <Section modifiers={[underTitle()]}>
      {state.isPending && <Text modifiers={[foregroundStyle('secondary')]}>Loading devices…</Text>}
      {(state.error || state.mutationError) && <VStack alignment="leading" spacing={8}>
        <Text modifiers={[font({ weight: 'semibold' })]}>Couldn’t update devices</Text>
        <Text modifiers={[foregroundStyle('secondary')]}>{state.mutationError || state.error?.message}</Text>
        {state.error && <Button onPress={() => void state.refetch()} modifiers={[disabled(state.isFetching || state.busy)]}>
          <Text>{state.isFetching ? 'Retrying…' : 'Try again'}</Text>
        </Button>}
      </VStack>}
      {!!state.data?.newDevices.length && <VStack alignment="leading" spacing={8}>
        <Text modifiers={[font({ weight: 'semibold' })]}>New device sign-in</Text>
        <Text modifiers={[foregroundStyle('secondary')]}>Review the devices below. Remove any you don’t recognize.</Text>
        <Button onPress={() => run({ kind: 'review' })} modifiers={[buttonStyle('borderless'), disabled(state.busy)]}><Text>Mark as reviewed</Text></Button>
      </VStack>}
    </Section>}
    {state.data && (['computer', 'access'] as const).map(role => <Section key={role}
      modifiers={role === 'computer' && !hasNotice ? [underTitle()] : []}
      title={role === 'computer' ? 'Agent computers' : 'Access devices'}
      footer={<Text>{role === 'computer' ? 'Run agents and keep your repositories here.' : 'Use Lucidity and control your agents. Offline devices stay listed. Open Lucidity on a device to register it.'}</Text>}>
      {groups.filter(group => group.role === role).map(group =>
        group.devices.length === 1 ? deviceRow(group.primary, group.sharedInstallationId) :
          <DisclosureGroup key={group.id}>
            <DisclosureGroup.Label>
              <DeviceLabel device={group.primary} status={groupStatus(group)} />
            </DisclosureGroup.Label>
            {group.devices.map(device => deviceRow(device, false, true))}
          </DisclosureGroup>
      )}
      {state.data && !groups.some(group => group.role === role) && <Text modifiers={[foregroundStyle('secondary')]}>
        {role === 'computer' ? 'No agent computers paired.' : 'No access devices registered.'}
      </Text>}
    </Section>)}
    <ListBottomInset />
  </ListScreen>;
}
