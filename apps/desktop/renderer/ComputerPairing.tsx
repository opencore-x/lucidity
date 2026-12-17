import { createContext, useEffect, useRef, useState } from 'react';
import { Info, Laptop, TriangleAlert } from 'lucide-react';
import type { ComputerSetupInfo } from '../src/protocol';
import { api } from './api';

export const ReturnToComputerSetup = createContext<((id: string) => void) | undefined>(undefined);

export const pairingNeedsSignIn = (info?: ComputerSetupInfo) => info?.status === 'failed' && info.message === 'Sign in again to manage this computer.';

export function PairingSignIn() {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const signIn = async () => {
    setBusy(true); setFailed(false);
    try { await api.request('signOut', undefined); }
    catch { setFailed(true); }
    finally { setBusy(false); }
  };
  return <><button className="quiet-button" disabled={busy} onClick={() => void signIn()}>Sign in again</button>
    {failed && <p role="alert">Couldn’t sign out. Try again.</p>}</>;
}

export function ComputerRow({ name, detail, will }: { name: string; detail?: string; will?: 'disconnect' | 'connect' }) {
  return <div className="onboarding-connection" data-will={will}>
    {will === 'disconnect' ? <TriangleAlert size={20} aria-hidden="true" /> : <Laptop size={20} aria-hidden="true" />}
    <div><strong>{name}</strong>{detail && <span>{detail}</span>}</div>
    {will && <span className="computer-pairing-effect">{will === 'disconnect' ? 'Will disconnect' : 'Will connect'}</span>}
  </div>;
}

export function PairingWarnings({ info, refresh }: { info?: ComputerSetupInfo; refresh: () => void }) {
  if (!info?.activeWork && !info?.sharedCredential) return null;
  return <div className="computer-pairing-warning" data-blocked={!!info.activeWork}>
    {info.activeWork ? <TriangleAlert size={16} aria-hidden="true" /> : <Info size={16} aria-hidden="true" />}
    <div>{info.activeWork && <p>Wait for the active work to finish before disconnecting this computer. <button className="settings-link" onClick={refresh}>Refresh status</button></p>}
      {info.sharedCredential && <p>Other computers and integrations using this shared API key keep access.</p>}</div>
  </div>;
}

/** A missing response leaves an operation unconfirmed. Only a host read can settle it. */
export function useComputerPairing(enabled: boolean, connectionKey: string, onResult?: (info: ComputerSetupInfo) => void) {
  const [info, setInfo] = useState<ComputerSetupInfo>();
  const [checking, setChecking] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const active = useRef(false);
  const request = useRef(0);
  const lock = useRef(false);
  const readGeneration = useRef(0);
  const onResultRef = useRef(onResult); onResultRef.current = onResult;
  const receive = (result: ComputerSetupInfo, settling: boolean) => {
    setInfo(result); setError('');
    if (settling && result.status === 'idle') return;
    if (settling) onResultRef.current?.(result);
    setChecking(result.status === 'preparing' || result.status === 'checking');
  };
  const read = async () => {
    if (lock.current) return;
    const readId = ++readGeneration.current;
    const version = request.current;
    const isCurrent = () => active.current && version === request.current && readId === readGeneration.current;
    try {
      const value = await api.request('computerSetupInfo', undefined);
      if (isCurrent()) receive(value, checking);
    } catch {
      if (isCurrent())
        setError(checking ? 'Lucidity couldn’t confirm the result yet. It will check again.' : 'Couldn’t check this computer. Try again.');
    }
  };
  useEffect(() => { active.current = true; return () => { active.current = false; request.current++; }; }, []);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: ReturnType<typeof setTimeout>;
    const refresh = async () => {
      await read();
      if (active && checking) timer = setTimeout(() => void refresh(), 1500);
    };
    void refresh();
    return () => { active = false; clearTimeout(timer); };
  }, [enabled, connectionKey, checking, sending]);
  const change = async (method: 'switchComputer' | 'disconnectComputer', expectedComputerId: string, expectedPairedAt: string) => {
    if (lock.current || checking) return;
    lock.current = true; request.current++;
    setSending(true); setError('');
    try {
      const result = await api.request(method, { expectedComputerId, expectedPairedAt });
      if (active.current) {
        setChecking(true);
        receive(result, true);
      }
    } catch {
      if (active.current) {
        setError('Lucidity couldn’t confirm the result yet. It will check again.');
        setChecking(true);
      }
    } finally { lock.current = false; if (active.current) setSending(false); }
  };
  return { info, checking, sending, error, read, change };
}
