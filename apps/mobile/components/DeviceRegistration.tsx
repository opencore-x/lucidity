import { useEffect, useRef } from 'react';
import { Alert, AppState } from 'react-native';
import { useRouter } from 'expo-router';
import { useAccountDevices } from '@/hooks/useAccountDevices';

export function DeviceRegistration() {
  const { data, refetch } = useAccountDevices();
  const router = useRouter();
  const shown = useRef(new Set<string>());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refetch(); });
    return () => subscription.remove();
  }, [refetch]);
  useEffect(() => {
    if (!data || AppState.currentState !== 'active') return;
    const devices = data.devices.filter(device => data.newDevices.includes(device.id) && !shown.current.has(device.id));
    if (!devices.length) return;
    devices.forEach(device => shown.current.add(device.id));
    Alert.alert('New device sign-in', `${devices.map(device => device.name).join(', ')} joined your Lucidity account.`, [
      { text: 'Later', style: 'cancel' }, { text: 'Review devices', onPress: () => router.push('/devices') },
    ]);
  }, [data, router]);
  return null;
}
