import { useCallback, useEffect, useRef, useState, type Ref } from 'react';
import { Monitor, RefreshCw, ShieldAlert, Smartphone, Tablet } from 'lucide-react';
import type { AccountDevice, DeviceList } from '@lucidity/shared';
import { api, errorText } from './api';
import { IconButton, Modal } from './ui';

export function DevicesSettings({ headingRef }: { headingRef?: Ref<HTMLHeadingElement> }) {
  const [list, setList] = useState<DeviceList>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [edit, setEdit] = useState<AccountDevice>();
  const [remove, setRemove] = useState<AccountDevice>();
  const [name, setName] = useState('');
  const generation = useRef(0);
  const loadingGeneration = useRef<number | undefined>(undefined);
  const owner = useRef<string | undefined>(undefined);
  const load = useCallback(async () => {
    const current = generation.current;
    if (loadingGeneration.current === current) return;
    loadingGeneration.current = current;
    setLoading(true);
    try { const result = await api.request('listDevices', undefined); if (current === generation.current) { setList(result); setError(''); } }
    catch (cause) { if (current === generation.current) setError(errorText(cause)); }
    finally { if (current === generation.current) { loadingGeneration.current = undefined; setLoading(false); } }
  }, []);
  useEffect(() => {
    void load();
    const unsubscribe = api.subscribe(event => {
      if (event.type !== 'connection') return;
      const next = event.connection.auth === 'signed-in' ? event.connection.account?.id : undefined;
      if (next === owner.current && next) return;
      owner.current = next; generation.current++;
      setList(undefined); setEdit(undefined); setRemove(undefined); setBusy(false);
      loadingGeneration.current = undefined; setLoading(false);
      setError(next ? '' : 'Sign in to manage your devices.');
      if (next) void load();
    });
    return () => { generation.current++; unsubscribe(); };
  }, [load]);
  const run = async (operation: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true); setError('');
    const current = generation.current;
    try { await operation(); if (current !== generation.current) return; setEdit(undefined); setRemove(undefined); await load(); }
    catch (cause) { if (current === generation.current) setError(errorText(cause)); }
    finally { if (current === generation.current) setBusy(false); }
  };
  const disabled = busy || loading;
  return <div className="devices-settings">
    <header className="devices-heading">
      <h2 id="settings-heading" tabIndex={-1} ref={headingRef}>Devices</h2>
      <IconButton variant="toolbar" label="Refresh devices" title={loading ? 'Refreshing devices…' : 'Refresh devices'} disabled={disabled} onClick={() => void load()}>
        <RefreshCw size={16} aria-hidden="true" className={loading ? 'worktree-spinner' : undefined} />
      </IconButton>
    </header>
    <p className="settings-intro">Manage access to your Lucidity account. Devices stay here when offline.</p>
    <p className="devices-security-note">Removing a device signs it out. Your saved conversations and notes stay on your account.</p>
    <span className="devices-refresh-status" role="status">{loading ? 'Refreshing devices…' : ''}</span>
    {error && <p role="alert" className="form-error">{error}</p>}
    {!list && !error && <p role="status">Loading devices…</p>}
    {!!list?.newDevices.length && <div className="device-alert" role="status"><ShieldAlert size={20} aria-hidden="true" />
      <div className="device-alert-copy"><strong>New device sign-in</strong>
        <p>{list.devices.filter(device => list.newDevices.includes(device.id)).map(device => device.name).join(', ')} joined your account. Remove anything you don’t recognize.</p>
      </div>
      <button className="quiet-button" disabled={disabled} onClick={() => void run(() => api.request('reviewDevices', { through: list.devices.reduce((latest, device) => device.createdAt > latest ? device.createdAt : latest, '') }))}>Mark as reviewed</button>
    </div>}
    {list && (['computer', 'access'] as const).map(role => <section className="settings-section" key={role} aria-label={role === 'computer' ? 'Agent computers' : 'Access devices'}>
      <h3>{role === 'computer' ? 'Agent computers' : 'Access devices'}</h3>
      <p className="settings-section-description">{role === 'computer' ? 'Run your agents and hold your repositories.' : 'Use Lucidity and control your paired computer.'}</p>
      {!list.devices.some(device => device.role === role) && <p className="devices-empty">{role === 'computer' ? 'No agent computers registered yet.' : 'No access devices registered yet.'} Open Lucidity on a device to register it.</p>}
      <ul className="account-device-list">{list?.devices.filter(device => device.role === role).map(device => {
        const Icon = device.kind === 'phone' ? Smartphone : device.kind === 'tablet' ? Tablet : Monitor;
        return <li key={device.id}><Icon size={22} aria-hidden="true" /><div className="account-device-copy">
          <strong>{device.name}</strong>
          <span>{[device.current && 'This device', device.inControl && 'In control', device.connected ? 'Connected' : 'Offline'].filter(Boolean).join(' · ')}</span>
          <span>Last seen {new Date(device.lastSeenAt).toLocaleString()}{device.appVersion ? ` · ${device.appVersion}` : ' · Version unknown'}</span>
        </div><div className="account-device-actions">
          <button className="quiet-button" disabled={disabled} aria-label={`Rename ${device.name}`} onClick={() => { setName(device.name); setEdit(device); }}>Rename</button>
          <button className="quiet-button" disabled={disabled} aria-label={`Remove ${device.name}`} onClick={() => setRemove(device)}>Remove</button>
        </div></li>;
      })}</ul>
    </section>)}
    {edit && <Modal title={`Rename ${edit.name}`} onClose={() => { if (!busy) setEdit(undefined); }}>
      <form onSubmit={event => { event.preventDefault(); void run(() => api.request('renameAccountDevice', { id: edit.id, name: name.trim() })); }}>
        <label>Device name<input autoFocus value={name} maxLength={120} disabled={busy} onChange={event => setName(event.target.value)} /></label>
        {error && <p role="alert" className="form-error">{error}</p>}
        <footer><button type="button" disabled={busy} onClick={() => setEdit(undefined)}>Cancel</button><button className="primary-button" disabled={busy || !name.trim()}>{busy ? 'Saving…' : 'Save'}</button></footer>
      </form>
    </Modal>}
    {remove && <Modal title={`Remove ${remove.name}?`} onClose={() => { if (!busy) setRemove(undefined); }}>
      <p>This disconnects the device and revokes its sign-in. It must sign in again to access Lucidity. Saved conversations and notes are kept.</p>
      {remove.current && <p>This is the device you are using now.</p>}
      {remove.sharedCredential && <p>This older computer uses a shared API key. Removing it also disconnects other integrations using that key.</p>}
      {error && <p role="alert" className="form-error">{error}</p>}
      <footer><button disabled={busy} onClick={() => setRemove(undefined)}>Cancel</button><button className="danger-button" disabled={busy} onClick={() => void run(async () => {
        await api.request('removeAccountDevice', { id: remove.id });
        if (remove.current) await api.request('signOut', undefined);
      })}>{busy ? 'Removing…' : 'Remove device'}</button></footer>
    </Modal>}
  </div>;
}
