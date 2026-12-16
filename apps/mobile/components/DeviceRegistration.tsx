import { useEffect, useRef } from 'react';
import { AppState, Platform } from 'react-native';
import { useRouter } from 'expo-router';
import { useAccountDevices } from '@/hooks/useAccountDevices';
import { useToastStore } from '@/stores/toastStore';

export function DeviceRegistration() {
  const { data, refetch } = useAccountDevices();
  const router = useRouter();
  const shown = useRef(new Set<string>());
  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => { if (state === 'active') void refetch(); });
    return () => subscription.remove();
  }, [refetch]);
  useEffect(() => {
    if (Platform.OS === 'ios' || !data || AppState.currentState !== 'active') return;
    const devices = data.devices.filter(device => data.newDevices.includes(device.id) && !shown.current.has(device.id));
    const toast = useToastStore.getState();
    // An undo toast is time-limited; this one can wait for the next refresh.
    if (!devices.length || toast.visible) return;
    devices.forEach(device => shown.current.add(device.id));
    toast.showToast(`New sign-in: ${devices.map(device => device.name).join(', ')}`, () => router.push('/devices'),
      { actionLabel: 'Review', durationMs: 8000 });
  }, [data, router]);
  return null;
}
