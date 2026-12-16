import { useEffect, useRef, useState } from 'react';
import { Bell, Monitor, Smartphone, Tablet } from 'lucide-react';
import type { AccountDevice } from '@lucidity/shared';
import type { ConnectionView } from '../src/protocol';
import { api, errorText } from './api';
import { Popover } from './Popover';
import './deviceNotifications.css';

export function DeviceNotifications({ accountId, onReview }: { accountId: string; onReview: () => void }) {
  const [devices, setDevices] = useState<AccountDevice[]>();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<'refresh' | 'approve'>();
  const [error, setError] = useState<{ action: 'refresh' | 'approve'; message: string }>();
  const active = useRef(false);
  const pending = useRef(false);
  const revision = useRef(0);
  const approveButton = useRef<HTMLButtonElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    active.current = true;
    let observed = false;
    const receive = (view: ConnectionView) => {
      if (view.auth !== 'signed-in' || view.account?.id !== accountId) {
        active.current = false;
        setDevices(undefined);
        setOpen(false);
        return;
      }
      if (view.newDevices !== undefined) {
        revision.current++;
        if (!view.newDevices.length && document.activeElement === approveButton.current) reviewButton.current?.focus();
        setDevices(view.newDevices);
      }
    };
    const unsubscribe = api.subscribe(event => {
      if (event.type === 'connection') { observed = true; receive(event.connection); }
    });
    void api.request('connection', undefined).then(view => {
      if (active.current && !observed) receive(view);
    }, () => {}); // Opening the bell can retry independently of this initial snapshot.
    return () => { active.current = false; unsubscribe(); };
  }, [accountId]);

  async function run(action: 'refresh' | 'approve', operation: () => Promise<void>) {
    if (!active.current || pending.current) return;
    pending.current = true;
    setBusy(action);
    setError(undefined);
    try { await operation(); }
    catch (cause) {
      if (active.current) setError({ action, message: errorText(cause) });
    } finally {
      pending.current = false;
      if (active.current) setBusy(undefined);
    }
  }

  const refresh = () => void run('refresh', async () => {
    const before = revision.current;
    const list = await api.request('listDevices', undefined);
    if (active.current && before === revision.current) {
      setDevices(list.devices.filter(device => list.newDevices.includes(device.id)));
    }
  });

  const approve = () => {
    const through = devices?.reduce((latest, device) => device.createdAt > latest ? device.createdAt : latest, '');
    if (!through) return;
    const hadFocus = document.activeElement === approveButton.current;
    void run('approve', async () => {
      await api.request('reviewDevices', { through, accountId });
      if (!active.current) return;
      // The request covers the devices shown when Approve was pressed. A later sign-in stays pending.
      setDevices(current => current?.filter(device => device.createdAt > through));
      if (hadFocus && (document.activeElement === approveButton.current || document.activeElement === document.body)) {
        reviewButton.current?.focus();
      }
    });
  };

  const count = devices?.length ?? 0;
  const label = count ? `Notifications, ${count} new device sign-in${count === 1 ? '' : 's'}` : 'Notifications';
  return <Popover label={label} className="device-notifications" showTooltip open={open}
    onOpenChange={next => { setOpen(next); if (next) refresh(); }}
    trigger={<><Bell size={15} aria-hidden="true" />{count > 0 && <span className="device-notifications-dot" aria-hidden="true" />}</>}>
    {close => <>
      <h2>Notifications</h2>
      {count > 0 && <>
        <h3>New device sign-ins</h3>
        <ul>{devices?.map(device => {
          const Icon = device.kind === 'phone' ? Smartphone : device.kind === 'tablet' ? Tablet : Monitor;
          return <li key={device.id}>
            <Icon size={16} aria-hidden="true" />
            <div><strong>{device.name}</strong><time dateTime={device.createdAt}>{new Date(device.createdAt).toLocaleString()}</time></div>
          </li>;
        })}</ul>
        <p>Approve to mark these sign-ins as reviewed.</p>
      </>}
      {busy === 'refresh' && !devices && <p role="status">Checking for new sign-ins…</p>}
      {!count && devices && !error && <p>No new device sign-ins.</p>}
      {error && <div role="alert" className="device-notifications-error">
        <strong>{error.action === 'refresh' ? 'Could not check for new sign-ins' : 'Could not approve sign-ins'}</strong>
        <p>{error.message}</p>
      </div>}
      <div className="device-notifications-actions">
        <button ref={reviewButton} className="quiet-button" onClick={() => { close(); onReview(); }}>Review devices</button>
        {error?.action === 'refresh' && <button className="quiet-button" onClick={() => {
          reviewButton.current?.focus();
          refresh();
        }}>Try again</button>}
        {count > 0 && <button ref={approveButton} className="primary-button" aria-disabled={!!busy} onClick={approve}>
          {busy === 'approve' ? 'Approving…' : 'Approve'}
        </button>}
      </div>
    </>}
  </Popover>;
}
