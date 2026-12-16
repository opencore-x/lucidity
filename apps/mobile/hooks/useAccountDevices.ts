import { useEffect, useRef } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useAuth } from '@clerk/clerk-expo';
import * as SecureStore from 'expo-secure-store';
import { DEVICE_INSTALLATION_PROOF_HEADER, DeviceListSchema, RegisterDeviceSchema, type DeviceList } from '@lucidity/shared';
import { apiClient, ApiError } from '@/api/client';
import { getDeviceId } from '@/lib/deviceId';
import { getDeviceInstallationProof } from '@/lib/deviceInstallationProof';
import { getControlDevice, saveControlDevice } from '@/lib/controlDevice';
import { version } from '../package.json';

export const deviceQueryKey = ['account-devices'] as const;
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
export async function loadAccountDevices(signal?: AbortSignal) {
  const [installationId, profile, proof] = await Promise.all([getDeviceId(), getControlDevice(), getDeviceInstallationProof()]);
  // The reminder installation has its own existing ID; never rotate its push token here.
  const savedReminderId = await SecureStore.getItemAsync('lucidity-reminder-device').catch(() => null);
  const reminderDeviceId = RegisterDeviceSchema.shape.reminderDeviceId.safeParse(savedReminderId ?? undefined);
  const registration = json('PUT', { ...profile, installationId, appVersion: version,
    ...(reminderDeviceId.success ? { reminderDeviceId: reminderDeviceId.data } : {}),
  });
  const headers = new Headers(registration.headers);
  if (proof) headers.set(DEVICE_INSTALLATION_PROOF_HEADER, proof);
  await apiClient('/api/devices/current', { ...registration, headers, signal, redirect: 'error' });
  return DeviceListSchema.parse(await apiClient('/api/devices', { signal }));
}

const deviceListQuery = {
  queryKey: deviceQueryKey,
  queryFn: ({ signal }: { signal: AbortSignal }) => loadAccountDevices(signal),
  retry: false,
};

const selectPendingSignIns = (list: DeviceList) =>
  list.devices.filter(device => list.newDevices.includes(device.id));

/** Read-only observer of the device registration query. */
export function usePendingDeviceSignIns() {
  return useQuery({ ...deviceListQuery, enabled: false, select: selectPendingSignIns });
}

export function useAccountDevices() {
  const { isSignedIn, signOut } = useAuth();
  const client = useQueryClient();
  const query = useQuery({ ...deviceListQuery, enabled: !!isSignedIn,
    staleTime: 60_000, refetchInterval: 300_000, refetchIntervalInBackground: false });
  useEffect(() => {
    if (query.error instanceof ApiError && query.error.code === 'DEVICE_REVOKED') void signOut().catch(() => {});
  }, [query.error, signOut]);
  const lock = useRef(false);
  const mutation = useMutation({ mutationFn: async (action: { kind: 'rename'; id: string; name: string } | { kind: 'remove'; id: string } | { kind: 'review' }) => {
    if (lock.current) return;
    lock.current = true;
    try {
      if (action.kind === 'review') {
        const through = query.data?.devices.reduce((latest, device) => device.createdAt > latest ? device.createdAt : latest, '');
        if (through) await apiClient('/api/devices/reviewed', json('POST', { through }));
      } else {
        const current = query.data?.devices.find(device => device.id === action.id)?.current;
        await apiClient(`/api/devices/${encodeURIComponent(action.id)}`, action.kind === 'rename' ? json('PATCH', { name: action.name.trim() }) : { method: 'DELETE' });
        if (current && action.kind === 'rename') await saveControlDevice(action.name.trim());
        if (current && action.kind === 'remove') { await signOut(); return; }
      }
      await client.invalidateQueries({ queryKey: deviceQueryKey });
    } finally { lock.current = false; }
  } });
  return { ...query, busy: mutation.isPending, mutationError: mutation.error?.message, act: mutation.mutateAsync };
}
