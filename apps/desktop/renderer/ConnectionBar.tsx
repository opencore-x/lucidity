import { useEffect, useRef, useState } from 'react';
import { LoaderCircle, Monitor, Smartphone, Tablet, Pencil, LogIn, Settings, ChevronsUpDown, LogOut, X } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import { api, errorText } from './api';
import { Popover } from './Popover';
import { CodeConnectionDetails, type CodeConnectionContext } from './CodeConnectionDetails';
import { ConnectionHistory } from './ConnectionHistory';
import { useConnectionHealth } from './useConnectionHealth';

const initial: ConnectionView = { auth: 'signed-out', connected: false, presence: null };
export function ConnectionBar({ compact = false, profile, reconnecting, onSettings, codeContext }: {
  compact?: boolean;
  profile?: boolean;
  reconnecting?: boolean;
  onSettings?: () => void;
  codeContext?: CodeConnectionContext;
}) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failedAvatar, setFailedAvatar] = useState<string>();
  const [editingName, setEditingName] = useState(false);
  const [name, setName] = useState('');
  const [moved, setMoved] = useState(false);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const [now, setNow] = useState(Date.now);
  const health = useConnectionHealth(view, codeContext, deviceOpen);
  const eventVersion = useRef(0);
  const deviceMenu = useRef<HTMLDivElement>(null);
  const previousControl = useRef<{ identity: string; readOnly: boolean } | undefined>(undefined);
  const identity = `${view.account?.id ?? ''}:${view.presence?.computer?.id ?? ''}:${view.device?.id ?? ''}`;
  useEffect(() => {
    if (view.presence?.automaticControl) { previousControl.current = undefined; setMoved(false); return; }
    if (view.auth !== 'signed-in') { previousControl.current = undefined; setMoved(false); return; }
    if (!view.connected || !view.presence?.daemonConnected || view.presence.readOnly === undefined) { setMoved(false); return; }
    const before = previousControl.current;
    previousControl.current = { identity, readOnly: view.presence.readOnly };
    if (view.presence.readOnly) { setMoved(false); return; }
    if (before?.identity !== identity || !before.readOnly) return;
    setMoved(true);
    const timer = setTimeout(() => setMoved(false), 3000);
    return () => clearTimeout(timer);
  }, [identity, view.auth, view.connected, view.presence?.daemonConnected, view.presence?.readOnly, view.presence?.automaticControl]);
  useEffect(() => {
    let active = true;
    const version = eventVersion.current;
    const unsubscribe = api.subscribe((event) => {
      if (active && event.type === 'connection') { eventVersion.current++; setView(event.connection); }
    });
    void api.request('connection', undefined).then((value) => {
      if (active && version === eventVersion.current) setView(value);
    }, (cause) => { if (active && version === eventVersion.current) setError(errorText(cause)); });
    return () => { active = false; unsubscribe(); };
  }, []);
  const inspectCode = deviceOpen && !!codeContext;
  useEffect(() => {
    if (!inspectCode) return;
    let active = true, pending = false;
    const refresh = async () => {
      setNow(Date.now());
      if (pending) return;
      pending = true;
      const version = eventVersion.current;
      try {
        const latest = await api.request('connection', undefined);
        if (active && version === eventVersion.current) setView(latest);
      } catch { /* Keep the last status while the renderer reconnects. */ }
      finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 1000);
    return () => { active = false; clearInterval(timer); };
  }, [inspectCode]);
  async function act(method: 'signIn' | 'signOut' | 'takeControl') {
    eventVersion.current++;
    setBusy(true); setError('');
    try { setView(await api.request(method, undefined)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  const localHost = !!view.localComputerId && view.localComputerId === view.presence?.computer?.id;
  const computer = (localHost ? view.device?.name : undefined) ?? view.presence?.computer?.name ?? view.presence?.machine ?? 'Paired computer';
  const controller = view.presence?.devices?.find(device => device.id === view.presence?.controllerId);
  const remoteControl = view.connected && (view.presence?.automaticControl
    ? !!view.presence.controllerId && view.presence.controllerId !== view.presence.deviceId : !!view.presence?.readOnly);
  const activeDevice = view.connected ? controller : undefined;
  const activeName = activeDevice?.id === view.device?.id ? view.device?.name : activeDevice?.name;
  const ActiveIcon = activeDevice?.kind === 'phone' ? Smartphone : activeDevice?.kind === 'tablet' ? Tablet : Monitor;
  const title = view.auth === 'signed-out' ? 'Continue your work on any device'
    : view.auth === 'waiting' ? 'Approve sign-in in your browser'
      : !view.connected ? 'Connecting to your computer…'
        : view.presence?.daemonConnected ? `${computer} · ${view.presence.automaticControl
          ? remoteControl && controller ? `Active on ${controller.name}` : 'Connected'
          : view.presence.readOnly ? controller ? `Controlled from ${controller.name}` : 'Viewing' : 'In control here'}`
          : view.presence?.computer === null ? 'No computer paired' : `${computer} is offline`;
  const message = error || view.message;
  const controls = <div className="connection-bar" role="region" aria-label="Computer connection">
    <Monitor size={15} aria-hidden="true" />
    <div className="connection-description">
      <strong>{title}</strong>
      {!profile && <span>{view.account?.email ?? (view.auth === 'waiting' ? `Request ${view.approvalCode}` : 'Sign in to access your repositories and conversations.')}</span>}
      {message && <span className="connection-error" role="alert">{message}</span>}
    </div>
    {view.auth === 'signed-out' && <button className="primary-button" disabled={busy} onClick={() => void act('signIn')}><LogIn size={14} /> Sign in</button>}
    {view.auth === 'waiting' && <><button className="quiet-button" disabled={busy} onClick={() => void act('signIn')}>Open browser</button><button className="quiet-button" disabled={busy} onClick={() => void act('signOut')}>Cancel</button></>}
    {view.auth === 'signed-in' && <>
      {view.connected && view.workReady !== false && view.presence?.daemonConnected && !view.presence.automaticControl && view.presence.readOnly && <button className="primary-button" disabled={busy} onClick={() => void act('takeControl')}>Use on this device</button>}
      {!compact && !profile && <button className="quiet-button" disabled={busy} onClick={() => void act('signOut')}>Sign out</button>}
    </>}
  </div>;
  if (profile) {
    const name = view.account?.name.trim() || 'Your account';
    const initials = name.split(/\s+/u).filter(Boolean).slice(0, 2).map(part => Array.from(part)[0]).join('').toLocaleUpperCase();
    const avatar = view.account?.avatarUrl ?? undefined;
    const showAvatar = avatar?.startsWith('https://') && failedAvatar !== avatar;
    return <Popover label="Profile and settings" className="sidebar-profile" trigger={<>
      <span className="profile-avatar" aria-hidden="true">{showAvatar
        ? <img src={avatar} alt="" width={28} height={28} referrerPolicy="no-referrer" draggable={false} onError={() => setFailedAvatar(avatar)} />
        : initials}</span>
      <span className="profile-identity"><strong>{name}</strong><span>Profile &amp; settings</span></span>
      <ChevronsUpDown size={14} aria-hidden="true" />
    </>}>{close => <>
      <div className="profile-summary"><strong>{name}</strong><span>{view.account?.email}</span></div>
      <div className="profile-actions">
        {onSettings && <button onClick={() => { close(); onSettings(); }}><Settings size={16} />Settings</button>}
        {view.auth === 'signed-in' && <button className="profile-sign-out" disabled={busy} onClick={() => void act('signOut')}><LogOut size={16} />Sign out</button>}
      </div>
      {controls}
    </>}</Popover>;
  }
  if (!compact) return controls;
  const attention = view.connected && !!view.presence?.daemonConnected && (!!message || view.presence.readOnly);
  const devices = view.presence?.devices ?? [];
  const ownId = view.device?.id ?? view.presence?.deviceId;
  const roster = view.device && !devices.some(device => device.id === ownId)
    ? [...devices, { ...view.device, connected: view.connected }] : devices;
  const hostDevices = roster.filter(device => device.id === ownId ? localHost
    : device.kind === 'desktop' && !!device.localComputerId && device.localComputerId === view.presence?.computer?.id);
  const hostDevice = hostDevices.find(device => device.id === ownId);
  const hostActive = view.connected && hostDevices.some(device => device.id === view.presence?.controllerId);
  const otherDevices = roster.filter(device => !hostDevices.includes(device));
  const editName = () => { setName(view.device?.name ?? hostDevice?.name ?? ''); setEditingName(true); };
  const saveName = async () => {
    // Keep focus inside the menu when the form is disabled and then removed.
    deviceMenu.current?.querySelector<HTMLButtonElement>('.device-edit')?.focus();
    setBusy(true); setError('');
    try { setView(await api.request('renameDevice', { name })); setEditingName(false); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  };
  return <div className="connection-health-anchor"><Popover label={codeContext ? 'Computer connection' : 'Connected computer'} onOpenChange={setDeviceOpen} className={`computer-badge${codeContext ? ' has-connection-health' : ''}${attention && !codeContext ? ' connection-attention' : ''}${moved ? ' control-moved' : ''}`}
    trigger={<><span className="computer-badge-icon">{codeContext ? <Monitor className={`connection-health-${health.status}`} size={15} aria-hidden="true" />
      : reconnecting ? <LoaderCircle className="computer-reconnecting-icon" size={15} aria-hidden="true" /> : <ActiveIcon size={15} aria-hidden="true" />}</span><span className="computer-badge-name">{activeName ?? computer}</span>
      <span className="computer-reconnecting" role="status">{reconnecting ? 'Reconnecting…' : ''}</span>
      <span className="sr-only" role="status">{moved ? 'Control moved here' : remoteControl ? `${view.presence?.automaticControl ? 'Active on' : 'Controlled from'} ${controller?.name ?? 'another device'}` : ''}</span></>}>
    {close => <div className="computer-devices" aria-label={codeContext ? 'Devices and Code connection' : title} ref={deviceMenu}>
      <div className="device-menu-heading"><span>Devices</span><div className="device-menu-actions">
        {onSettings && <button className="icon-button" aria-label="Device settings" title="Manage or remove devices" onClick={() => { close(); onSettings(); }}><Settings size={15} /></button>}
        {codeContext && <button className="icon-button" aria-label="Close Devices" onClick={close}><X size={15} /></button>}
      </div>
      </div>
      <div className="coding-computer-card"><Monitor size={18} aria-hidden="true" /><div>
        <div className="device-title"><strong>{hostDevice ? view.device?.name ?? hostDevice.name : computer}</strong>
          {(hostDevice || hostActive) && <span>{[hostDevice && 'This device', hostActive && (view.presence?.automaticControl ? 'Active' : 'In control')].filter(Boolean).join(' · ')}</span>}
          {!codeContext && <span className={`device-connection${view.connected && view.presence?.daemonConnected ? ' connected' : ''}`}>{view.connected && view.presence?.daemonConnected ? 'Connected' : 'Offline'}</span>}
          {hostDevice && view.connected && hostDevice.connected && <button className="icon-button device-edit" aria-label="Rename this device" onClick={editName}><Pencil size={13} /></button>}</div>
        <span className="computer-description">Runs your agents and holds your repositories.</span>
        {codeContext && <CodeConnectionDetails view={view} context={codeContext} now={now} status={health.status} />}
      </div></div>
      {codeContext && <ConnectionHistory report={health.history} now={now} />}
      {!codeContext && !roster.length && <span role="status">{title}</span>}
      {message && <span className="connection-error" role="alert">{message}</span>}
      {codeContext && !!otherDevices.length && <span className="connection-other-devices">Other devices</span>}
      {!!otherDevices.length && <ul className="control-devices" aria-label="Other devices">{otherDevices.map(device => {
        const Icon = device.kind === 'phone' ? Smartphone : device.kind === 'tablet' ? Tablet : Monitor;
        const own = device.id === ownId;
        return <li key={device.id}><Icon size={16} aria-hidden="true" /><div><strong>{own ? view.device?.name ?? device.name : device.name}</strong>
          <span>{[own && 'This device', view.connected && device.id === view.presence?.controllerId && (view.presence?.automaticControl ? 'Active' : 'In control'), (!view.connected || !device.connected) && (codeContext ? 'Off relay' : 'Offline')].filter(Boolean).join(' · ') || (codeContext ? 'On relay' : 'Connected')}</span></div>
          {own && view.connected && device.connected && <button className="icon-button device-edit" aria-label="Rename this device" onClick={() => { setName(view.device?.name ?? device.name); setEditingName(true); }}><Pencil size={13} /></button>}
        </li>;
      })}</ul>}
      {editingName && <form className="device-rename" onSubmit={event => { event.preventDefault(); void saveName(); }}>
        <label htmlFor="control-device-name">Device name</label><input id="control-device-name" autoFocus maxLength={120} value={name} onChange={event => setName(event.target.value)} />
        <div><button className="quiet-button" type="button" disabled={busy} onClick={() => setEditingName(false)}>Cancel</button><button className="primary-button" disabled={busy || !name.trim()}>Save</button></div>
      </form>}
      {view.connected && view.workReady !== false && view.presence?.daemonConnected && !view.presence.automaticControl && view.presence.readOnly && <button className="primary-button" disabled={busy} onClick={() => void act('takeControl')}>Use here</button>}
    </div>}
  </Popover>{!deviceOpen && health.warning && <span className="connection-health-warning" role="status">{health.warning}</span>}</div>;
}
