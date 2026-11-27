import { useEffect, useState } from 'react';
import type { AccountDevice } from '@lucidity/shared';
import { api } from './api';
import { InlineNotice } from './InlineNotice';
export function DeviceSignInNotice({ onReview }: { onReview: () => void }) {
  const [devices, setDevices] = useState<AccountDevice[]>([]);
  // Dismissing hides these devices until the app restarts; they stay new in Devices until reviewed there.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  useEffect(() => {
    let active = true, receivedEvent = false;
    const unsubscribe = api.subscribe(event => { if (event.type === 'connection') { receivedEvent = true; setDevices(event.connection.newDevices ?? []); } });
    void api.request('connection', undefined).then(view => { if (active && !receivedEvent) setDevices(view.newDevices ?? []); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  const shown = devices.filter(device => !dismissed.has(device.id));
  return shown.length ? <InlineNotice className="device-alert" text={`New device sign-in: ${shown.map(device => device.name).join(', ')}`}
    actions={<button onClick={onReview}>Review devices</button>}
    onDismiss={() => setDismissed(new Set([...dismissed, ...shown.map(device => device.id)]))} /> : null;
}
