import { useEffect, useState } from 'react';
import type { AccountDevice } from '@lucidity/shared';
import { api } from './api';
import { InlineNotice } from './InlineNotice';
export function DeviceSignInNotice({ onReview }: { onReview: () => void }) {
  const [devices, setDevices] = useState<AccountDevice[]>([]);
  useEffect(() => {
    let active = true, receivedEvent = false;
    const unsubscribe = api.subscribe(event => { if (event.type === 'connection') { receivedEvent = true; setDevices(event.connection.newDevices ?? []); } });
    void api.request('connection', undefined).then(view => { if (active && !receivedEvent) setDevices(view.newDevices ?? []); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  return devices.length ? <InlineNotice className="device-alert" text={`New device sign-in: ${devices.map(device => device.name).join(', ')}`}
    actions={<button onClick={onReview}>Review devices</button>} /> : null;
}
