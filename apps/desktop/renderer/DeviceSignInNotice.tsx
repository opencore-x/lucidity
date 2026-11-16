import { useEffect, useState } from 'react';
import type { AccountDevice } from '@lucidity/shared';
import { api } from './api';
export function DeviceSignInNotice({ onReview }: { onReview: () => void }) {
  const [devices, setDevices] = useState<AccountDevice[]>([]);
  useEffect(() => {
    let active = true;
    const unsubscribe = api.subscribe(event => { if (event.type === 'connection') setDevices(event.connection.newDevices ?? []); });
    void api.request('connection', undefined).then(view => { if (active) setDevices(view.newDevices ?? []); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  return devices.length ? <div className="device-alert" role="status"><span>New device sign-in: {devices.map(device => device.name).join(', ')}</span><button onClick={onReview}>Review devices</button></div> : null;
}
