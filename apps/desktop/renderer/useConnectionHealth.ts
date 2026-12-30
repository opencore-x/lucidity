import { useEffect, useState } from 'react';
import type { ConnectionHealth } from '@lucidity/shared';
import type { ConnectionView } from '../src/protocol';
import { api } from './api';
import type { CodeConnectionContext } from './CodeConnectionDetails';

export function useConnectionHealth(view: ConnectionView, context: CodeConnectionContext | undefined, open: boolean) {
  const accountId = view.auth === 'signed-in' && !view.signInRequired ? view.account?.id : undefined;
  const paired = view.presence?.computer;
  const computerId = paired === null ? undefined : paired?.id ?? context?.computerId;
  const key = accountId && computerId && context?.accountId === accountId &&
    (!context.computerId || context.computerId === computerId) ? JSON.stringify([accountId, computerId]) : undefined;
  const relayReady = view.connected && view.presence?.daemonConnected === true;
  const down = !!key && (!!view.presence || !view.connected) && !relayReady;
  const [clock, setClock] = useState(Date.now);
  const [since, setSince] = useState<{ key: string; at: number }>();
  const [snapshot, setSnapshot] = useState<{ key: string; latest: ConnectionHealth; history?: ConnectionHealth }>();
  const saved = snapshot?.key === key ? snapshot : undefined;
  const timing = down || (saved?.latest.unstableUntil ?? 0) > clock;

  useEffect(() => { setSnapshot(previous => previous?.key === key ? previous : undefined); }, [key]);
  useEffect(() => {
    if (!down || !key) { setSince(undefined); return; }
    const at = Date.now();
    setClock(at);
    setSince({ key, at });
  }, [down, key]);
  useEffect(() => {
    if (!timing) return;
    const timer = setInterval(() => setClock(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [timing]);
  useEffect(() => {
    if (!key || !accountId || !computerId || !relayReady) return;
    let active = true, pending = false;
    const refresh = async () => {
      if (pending || document.visibilityState === 'hidden') return;
      pending = true;
      try {
        const latest = await api.request('connectionHealth', { accountId, computerId, history: open });
        if (active && latest?.computerId === computerId) {
          setClock(Date.now());
          setSnapshot(previous => ({ key, latest, history: latest.history ? latest : previous?.key === key ? previous.history : undefined }));
        }
      } catch { /* Keep the last observation for this computer during an outage. */ }
      finally { pending = false; }
    };
    void refresh();
    const timer = setInterval(refresh, 30_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { active = false; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [accountId, computerId, key, open, relayReady]);

  const direct = !!key && view.directReadEvidence?.some(item => item.state === 'verified' && (item.verifiedUntil ?? 0) > clock);
  const status = !key ? 'unknown' : down ? direct ? 'unstable' : 'unreachable'
    : !relayReady || !saved ? 'unknown' : (saved.latest.unstableUntil ?? 0) > clock ? 'unstable' : 'healthy';
  const warning = status === 'unstable' && !down ? 'Connection is unstable. Messages and replies may take longer.'
    : down && since && since.key === key && clock - since.at >= 15_000
      ? context?.workspace?.directSend ? 'Relay unavailable. You can still try sending directly.'
        : direct ? 'Relay unavailable. Local access is verified.' : 'Computer unreachable. Saved messages will wait.'
      : undefined;
  return { status, warning, history: saved?.history } as const;
}
