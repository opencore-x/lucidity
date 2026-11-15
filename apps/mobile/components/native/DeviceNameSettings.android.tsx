import { View, Text } from 'react-native';
import { Host, Button, TextInput, useNativeState } from '@expo/ui';
import { Column } from '@expo/ui/jetpack-compose';
import { useControlDeviceName } from '@/hooks/useControlDeviceName';
import { useColorScheme } from '@/hooks/useColorScheme';
import { SURFACES } from '@/lib/androidTheme';

function NameField({ name, saving, save }: { name: string; saving: boolean; save: (value: string) => Promise<void> }) {
  const text = useNativeState(name);
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme];
  return <Host matchContents={{ vertical: true }} style={{ width: '100%' }} colorScheme={colorScheme} seedColor="#000000"><Column>
    <TextInput value={text} maxLength={120} placeholder="Device name" editable={!saving} textStyle={{ color: s.foreground, fontSize: 17 }} style={{ padding: 12 }} />
    <Button onPress={() => void save(text.value)} disabled={saving} label={saving ? 'Saving…' : 'Save name'} variant="text" />
  </Column></Host>;
}

export function DeviceNameSettings() {
  const state = useControlDeviceName();
  const { colorScheme } = useColorScheme();
  const s = SURFACES[colorScheme];
  return <View style={{ padding: 16, gap: 8, borderRadius: 16, backgroundColor: s.card }}>
    <Text style={{ color: s.foreground, fontSize: 17 }}>This device</Text>
    {state.name !== undefined && <NameField key={state.name} name={state.name} saving={state.saving} save={state.save} />}
    <Text accessibilityLiveRegion="polite" style={{ color: s.muted, fontSize: 13 }}>{state.error || 'This name appears when you control Lucidity from this device.'}</Text>
  </View>;
}
