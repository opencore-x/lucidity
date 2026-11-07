import { useEffect, useState } from 'react';
import { Monitor, LogIn } from 'lucide-react';
import type { ConnectionView } from '../src/protocol';
import { api, errorText } from './api';

const initial: ConnectionView = { auth: 'signed-out', connected: false, presence: null };
export function ConnectionBar() {
  const [view, setView] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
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
  return <div className="connection-bar" role="region" aria-label="Computer connection">
    <Monitor size={15} aria-hidden="true" />
    <div className="connection-description">
      <strong>{title}</strong>
      <span>{view.account?.email ?? (view.auth === 'waiting' ? `Request ${view.approvalCode}` : 'Sign in to access the same coding workspaces as your phone.')}</span>
      {message && <span className="connection-error" role="alert">{message}</span>}
    </div>
    {view.auth === 'signed-out' && <button className="primary-button" disabled={busy} onClick={() => void act('signIn')}><LogIn size={14} /> Sign in</button>}
    {view.auth === 'waiting' && <><button className="quiet-button" disabled={busy} onClick={() => void act('signIn')}>Open browser</button><button className="quiet-button" disabled={busy} onClick={() => void act('signOut')}>Cancel</button></>}
    {view.auth === 'signed-in' && <>
      {view.connected && view.workReady !== false && view.presence?.daemonConnected && view.presence.readOnly && <button className="primary-button" disabled={busy} onClick={() => void act('takeControl')}>Use on this device</button>}
      <button className="quiet-button" disabled={busy} onClick={() => void act('signOut')}>Sign out</button>
    </>}
  </div>;
}
