import { useEffect, useState } from 'react';
import { Check } from 'lucide-react';
import type { AccountDevice } from '@lucidity/shared';
import { api, errorText } from './api';
import { InlineNotice } from './InlineNotice';
export function DeviceSignInNotice({ onReview }: { onReview: () => void }) {
  const [devices, setDevices] = useState<AccountDevice[]>([]);
  // Dismissing hides these devices until the app restarts; they stay new in Devices until reviewed there.
  const [dismissed, setDismissed] = useState<ReadonlySet<string>>(new Set());
  const [approving, setApproving] = useState(false), [error, setError] = useState('');
  useEffect(() => {
    let active = true, receivedEvent = false;
    const unsubscribe = api.subscribe(event => { if (event.type === 'connection') { receivedEvent = true; setDevices(event.connection.newDevices ?? []); } });
    void api.request('connection', undefined).then(view => { if (active && !receivedEvent) setDevices(view.newDevices ?? []); }).catch(() => {});
    return () => { active = false; unsubscribe(); };
  }, []);
  const shown = devices.filter(device => !dismissed.has(device.id));
  // Approving marks these sign-ins reviewed, the same as Mark as reviewed in Devices.
  const approve = async () => {
    setApproving(true); setError('');
    try { await api.request('reviewDevices', { through: shown.reduce((latest, device) => device.createdAt > latest ? device.createdAt : latest, '') }); }
    catch (cause) { setError(errorText(cause)); }
    finally { setApproving(false); }
  };
  return shown.length ? <InlineNotice className="device-alert" text={error || `New device sign-in: ${shown.map(device => device.name).join(', ')}`}
    actions={<>
      <button onClick={() => void approve()} disabled={approving}><Check size={14} aria-hidden="true" />{approving ? 'Approving…' : 'Approve'}</button>
      <button onClick={onReview}>Review devices</button>
    </>}
    onDismiss={() => setDismissed(new Set([...dismissed, ...shown.map(device => device.id)]))} /> : null;
}
