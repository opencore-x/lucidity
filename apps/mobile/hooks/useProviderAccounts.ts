import { useCallback, useEffect, useRef, useState } from 'react';
import { type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';
import { useComputerStore, useComputerAvailability } from '@/stores/computerStore';

export function useProviderAccounts() {
  const userId = useComputerStore(s => s.account);
  const presence = useComputerStore(s => s.presence);
  const availability = useComputerAvailability('getConfig');
  const owner = `${userId}:${presence?.computer?.id}`;
  const [loaded, setLoaded] = useState<{ owner: string; view: ProviderAccountsView } | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const current = useRef(owner); current.current = owner;
  const working = useRef(false), alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const send = useCallback(async (command: ProviderAccountCommand) => {
    if (working.current || !availability.canSend) return null;
    if (command.action !== 'list' && presence?.readOnly !== false) { setError('Use this device to control Lucidity before changing accounts.'); return null; }
    working.current = true; setBusy(true);
    const client = getSharedRoomClient();
    try {
      if (!client) throw new Error('Connect to Lucidity to manage AI accounts.');
      const view = await client.providerAccounts(command);
      if (!alive.current || current.current !== owner || getSharedRoomClient() !== client) return null;
      setLoaded({ owner, view }); setError(''); return view;
    } catch (cause) { if (alive.current && current.current === owner) setError(cause instanceof Error ? cause.message : 'Account settings are unavailable.'); return null; }
    finally { working.current = false; if (alive.current) setBusy(false); }
  }, [owner, availability.canSend, presence?.readOnly]);
  useEffect(() => { setError(''); void send({ action: 'list' }); }, [send]);
  const view = loaded?.owner === owner ? loaded.view : null;
  const waiting = view?.logins.some(login => login.state === 'waiting');
  useEffect(() => { if (!waiting) return; const timer = setInterval(() => void send({ action: 'list' }), 2000); return () => clearInterval(timer); }, [waiting, send]);
  return { view, error, busy, send, connected: availability.canSend, writable: availability.canSend && presence?.readOnly === false && !busy, detail: availability.detail };
}
