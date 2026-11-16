import { useState } from 'react';
import { Alert } from 'react-native';
import { Button, HStack, Image, Section, Text, TextField, VStack, useNativeState } from '@expo/ui/swift-ui';
import type { AccountDevice } from '@lucidity/shared';
import { ListScreen, underTitle } from './ListScreen';
import { ListBottomInset } from './ListBottomInset';
import { useAccountDevices } from '@/hooks/useAccountDevices';
import { accessibilityLabel, disabled, font, foregroundStyle, frame } from '@/lib/ui/modifiers';
import { removalMessage, deviceStatus } from './deviceSettingsText';

function Rename({ device, busy, save, cancel }: { device: AccountDevice; busy: boolean; save: (name: string) => void; cancel: () => void }) {
  const name = useNativeState(device.name);
  return <Section title={`Rename ${device.name}`}>
    <TextField text={name} maxLength={120} placeholder="Device name" modifiers={[accessibilityLabel('Device name'), disabled(busy)]} />
    <Button onPress={() => save(name.get())} modifiers={[disabled(busy)]}><Text>{busy ? 'Saving…' : 'Save name'}</Text></Button>
    <Button onPress={cancel} modifiers={[disabled(busy)]}><Text>Cancel</Text></Button>
  </Section>;
}
export default function DevicesScreen() {
  const state = useAccountDevices();
  const [edit, setEdit] = useState<AccountDevice>();
  const run = (action: Parameters<typeof state.act>[0]) => { void state.act(action).then(() => setEdit(undefined)).catch(() => {}); };
  const remove = (device: AccountDevice) => Alert.alert(`Remove ${device.name}?`, removalMessage(device), [
    { text: 'Cancel', style: 'cancel' }, { text: 'Remove device', style: 'destructive', onPress: () => run({ kind: 'remove', id: device.id }) },
  ]);
  return <ListScreen title="Devices">
    <Section modifiers={[underTitle()]} footer={<Text>Devices stay listed when offline. Open Lucidity on each device to register it.</Text>}>
      <Button onPress={() => void state.refetch()} modifiers={[disabled(state.busy)]}><Text>Refresh devices</Text></Button>
      {state.isPending && <Text>Loading devices…</Text>}
      {(state.error || state.mutationError) && <Text>{state.mutationError || state.error?.message}</Text>}
      {!!state.data?.newDevices.length && <><Text>New device sign-in. Review the devices below and remove anything you don’t recognize.</Text><Button onPress={() => run({ kind: 'review' })} modifiers={[disabled(state.busy)]}><Text>Mark as reviewed</Text></Button></>}
    </Section>
    {edit && <Rename key={edit.id} device={edit} busy={state.busy} save={name => run({ kind: 'rename', id: edit.id, name })} cancel={() => setEdit(undefined)} />}
    {(['computer', 'access'] as const).map(role => <Section key={role} title={role === 'computer' ? 'Agent computers' : 'Access devices'}
      footer={<Text>{role === 'computer' ? 'Run your agents and hold your repositories.' : 'Use Lucidity and control your paired computer.'}</Text>}>
      {state.data?.devices.filter(device => device.role === role).map(device => <VStack key={device.id} alignment="leading" spacing={10} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <HStack spacing={12}>
          <Image systemName={device.kind === 'phone' ? 'iphone' : device.kind === 'tablet' ? 'ipad' : 'desktopcomputer'} size={22} />
          <VStack alignment="leading" spacing={4}>
            <Text modifiers={[font({ size: 17, weight: 'semibold' })]}>{device.name}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{deviceStatus(device)}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{`Last seen ${new Date(device.lastSeenAt).toLocaleString()}`}</Text>
            <Text modifiers={[font({ size: 13 }), foregroundStyle('secondary')]}>{device.appVersion || 'Version unknown'}</Text>
          </VStack>
        </HStack>
        <HStack spacing={20}>
          <Button onPress={() => setEdit(device)} modifiers={[disabled(state.busy), accessibilityLabel(`Rename ${device.name}`)]}><Text>Rename</Text></Button>
          <Button role="destructive" onPress={() => remove(device)} modifiers={[disabled(state.busy), accessibilityLabel(`Remove ${device.name}`)]}><Text>Remove</Text></Button>
        </HStack>
      </VStack>)}
    </Section>)}
    <ListBottomInset />
  </ListScreen>;
}
