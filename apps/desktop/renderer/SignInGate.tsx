import { useEffect, useRef, useState, type ReactNode } from 'react';
import { DesktopShell } from './DesktopShell';
import { flushPersonalDrafts } from './personalDrafts';
import { BrandMark } from './BrandMark';
import type { ConnectionView } from '../src/protocol';
import { api, errorText } from './api';
import { flushBuffers } from './buffers';
import { ConnectionBar } from './ConnectionBar';

/** Authentication is the entry point. The editor never mounts for a signed-out
 * account, including after sign-out; its local recovery data remains intact. */
export function SignInGate({ children }: { children?: ReactNode }) {
  const [connection, setConnection] = useState<ConnectionView | null>(null);
  const [error, setError] = useState('');
  const current = useRef(connection); current.current = connection;
  useEffect(() => {
    let active = true, revision = 0;
    const unsubscribe = api.subscribe((event) => {
      if (event.type === 'connection') { revision++; if (active) setConnection(event.connection); }
      if (event.type === 'prepareClose' && current.current?.auth !== 'signed-in') {
        void Promise.resolve().then(() => { flushPersonalDrafts(); return flushBuffers(); }).then(() => api.request('confirmClose', { saved: true }), async (cause) => {
          if (active) setError(errorText(cause));
          await api.request('confirmClose', { saved: false });
        });
      }
    });
    void api.request('connection', undefined).then((view) => {
      if (active && revision === 0) setConnection(view);
    }, (cause) => { if (active) setError(errorText(cause)); });
    return () => { active = false; unsubscribe(); };
  }, []);
  if (connection?.auth === 'signed-in' && connection.account) return children ?? <DesktopShell key={connection.account.id} accountId={connection.account.id} />;
  return <main className="sign-in-screen">
    <section className="sign-in-card" aria-label="Lucidity Code sign-in">
      <div className="sign-in-brand"><BrandMark size={38} /><span>Lucidity Code</span></div>
      <h1>Your work, wherever you are.</h1>
      <p>Sign in to connect to your paired computer and continue the same coding work you started on your phone.</p>
      {connection ? <ConnectionBar /> : <p role="status">Checking sign-in…</p>}
      {error && <p className="form-error" role="alert">{error}</p>}
    </section>
  </main>;
}
