import { useEffect, useState } from 'react';
import { Monitor, LogIn, Settings, ChevronsUpDown, LogOut } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import { api, errorText } from './api';
import { Popover } from './Popover';

const initial: ConnectionView = { auth: 'signed-out', connected: false, presence: null };
export function ConnectionBar({ compact = false, profile, onSettings }: {
  compact?: boolean;
  profile?: boolean;
  onSettings?: () => void;
}) {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [failedAvatar, setFailedAvatar] = useState<string>();
  useEffect(() => {
    let active = true;
    const unsubscribe = api.subscribe((event) => { if (active && event.type === 'connection') setView(event.connection); });
    void api.request('connection', undefined).then((value) => { if (active) setView(value); }, (cause) => { if (active) setError(errorText(cause)); });
    return () => { active = false; unsubscribe(); };
  }, []);
  async function act(method: 'signIn' | 'signOut' | 'takeControl') {
    setBusy(true); setError('');
    try { setView(await api.request(method, undefined)); }
    catch (cause) { setError(errorText(cause)); }
    finally { setBusy(false); }
  }
  const computer = view.presence?.computer?.name ?? view.presence?.machine ?? 'Paired computer';
  const title = view.auth === 'signed-out' ? 'Continue your work on any device'
    : view.auth === 'waiting' ? 'Approve sign-in in your browser'
      : !view.connected ? 'Connecting to your computer…'
        : view.presence?.daemonConnected ? `${computer} · ${view.presence.readOnly ? 'Viewing' : 'In control'}`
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
      {view.connected && view.workReady !== false && view.presence?.daemonConnected && view.presence.readOnly && <button className="primary-button" disabled={busy} onClick={() => void act('takeControl')}>Use on this device</button>}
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
  const attention = !!message || !view.connected || !view.presence?.daemonConnected || view.presence.readOnly;
  return <Popover label="Connected computer" className={`computer-badge${attention ? ' connection-attention' : ''}`}
    trigger={<><span className="computer-badge-icon"><Monitor size={15} aria-hidden="true" /></span><span className="computer-badge-name">{computer}</span></>}>
    <div className="computer-explanation">
      <strong>Your coding computer</strong>
      <p>This is the paired computer that runs your coding agents and holds your repositories and worktrees.</p>
      <span role="status">{title}</span>
      {message && <span className="connection-error" role="alert">{message}</span>}
    </div>
  </Popover>;
}
