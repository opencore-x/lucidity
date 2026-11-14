import { Platform } from 'react-native';
import * as SecureStore from 'expo-secure-store';
import { ControlDeviceProfileSchema, type ControlDeviceProfile } from '@lucidity/shared';

const KEY = 'lucid.device-name';
let current: ControlDeviceProfile | undefined;
export function currentControlDevice(): ControlDeviceProfile { return current ?? defaultControlDevice(); }
export function defaultControlDevice(): ControlDeviceProfile {
  if (Platform.OS === 'ios') return Platform.isPad ? { name: 'iPad', kind: 'tablet' } : { name: 'iPhone', kind: 'phone' };
  const model = Platform.OS === 'android' ? Platform.constants.Model : undefined;
  return { name: model?.trim().slice(0, 120) || 'Android phone', kind: 'phone' };
}
export async function getControlDevice(): Promise<ControlDeviceProfile> {
  const profile = defaultControlDevice();
  try {
    const name = await SecureStore.getItemAsync(KEY);
    current = name ? ControlDeviceProfileSchema.parse({ ...profile, name }) : profile;
  } catch { current = profile; }
  return current;
}
export async function saveControlDevice(name: string): Promise<ControlDeviceProfile> {
  const profile = ControlDeviceProfileSchema.parse({ ...defaultControlDevice(), name });
  await SecureStore.setItemAsync(KEY, profile.name);
  current = profile;
  return profile;
}
