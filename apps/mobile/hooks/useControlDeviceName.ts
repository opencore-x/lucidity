import { apiClient } from '@/api/client';
import { loadAccountDevices, useAccountDevices } from './useAccountDevices';
import { useEffect, useRef, useState } from 'react';
import { getControlDevice, saveControlDevice } from '@/lib/controlDevice';
import { getSharedRoomClient } from '@/lib/roomClient';

export function useControlDeviceName() {
  const [name, setName] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const devices = useAccountDevices();
  const remoteName = devices.data?.devices.find(device => device.current)?.name;
  useEffect(() => { if (remoteName && !pending.current) setName(remoteName); }, [remoteName]);
  useEffect(() => {
    let active = true;
    void getControlDevice().then(profile => { if (active) setName(current => current ?? profile.name); });
    return () => { active = false; };
  }, []);
  async function save(value: string) {
    if (pending.current) return;
    if (!value.trim() || value.trim().length > 120) {
      setError('Use a name between 1 and 120 characters.');
      return;
    }
    pending.current = true;
    setSaving(true); setError('');
    try {
      const list = await loadAccountDevices();
      const current = list.devices.find(device => device.current);
      if (!current) throw new Error('Reconnect before renaming this device.');
      await apiClient(`/api/devices/${current.id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name: value.trim() }) });
      const profile = await saveControlDevice(value.trim());
      getSharedRoomClient()?.setDeviceProfile(profile);
      setName(profile.name);
      await devices.refetch();
    } catch {
      setError('Could not save the name. Your text is kept here; try again.');
    } finally { pending.current = false; setSaving(false); }
  }
  return { name, error, saving, save };
}
