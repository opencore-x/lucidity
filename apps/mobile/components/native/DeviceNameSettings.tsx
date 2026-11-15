import { Button, Section, Text, TextField, useNativeState } from '@expo/ui/swift-ui';
import { accessibilityLabel, disabled } from '@/lib/ui/modifiers';
import { useControlDeviceName } from '@/hooks/useControlDeviceName';

function NameField({ name, saving, save }: { name: string; saving: boolean; save: (value: string) => Promise<void> }) {
  const text = useNativeState(name);
  return <>
    <TextField text={text} maxLength={120} placeholder="Device name" modifiers={[accessibilityLabel('Device name'), disabled(saving)]} />
    <Button onPress={() => void save(text.get())} modifiers={[disabled(saving)]}><Text>{saving ? 'Saving…' : 'Save name'}</Text></Button>
  </>;
}

export function DeviceNameSettings() {
  const state = useControlDeviceName();
  return <Section title="This device" footer={<Text>{state.error || 'This name appears when you control Lucidity from this device.'}</Text>}>
    {state.name !== undefined && <NameField key={state.name} name={state.name} saving={state.saving} save={state.save} />}
  </Section>;
}
