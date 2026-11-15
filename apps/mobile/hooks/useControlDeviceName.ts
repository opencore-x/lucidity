import { useEffect, useRef, useState } from 'react';
import { getControlDevice, saveControlDevice } from '@/lib/controlDevice';
import { getSharedRoomClient } from '@/lib/roomClient';

export function useControlDeviceName() {
  const [name, setName] = useState<string>();
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  useEffect(() => {
    let active = true;
    void getControlDevice().then(profile => { if (active) setName(profile.name); });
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
      const profile = await saveControlDevice(value);
      getSharedRoomClient()?.setDeviceProfile(profile);
      setName(profile.name);
    } catch {
      setError('Could not save the name. Your text is kept here; try again.');
    } finally { pending.current = false; setSaving(false); }
  }
  return { name, error, saving, save };
}
