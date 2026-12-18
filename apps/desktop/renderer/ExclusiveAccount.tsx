import { LockKeyhole } from 'lucide-react';
import { useState } from 'react';
import type { ExclusiveAccount } from '../src/exclusiveAccount';
import { api } from './api';
import './exclusiveAccount.css';

export function AccountPin({ account, onModels }: { account: ExclusiveAccount; onModels: () => void }) {
  const text = account.label ? `${account.state === 'ready' ? 'Using' : 'Required:'} ${account.label} · Codex`
    : account.state === 'checking' ? 'Checking account…' : 'Account required';
  return <button className="exclusive-pin" type="button" title={text} disabled={!account.id} onClick={onModels}>
    <LockKeyhole size={13} aria-hidden /><span>{text}</span>
  </button>;
}

export function AccountRecovery({ account, computerId, offline, onAccounts }: {
  account: ExclusiveAccount; computerId?: string; offline: boolean; onAccounts: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const { state, label, id } = account;
  if (state === 'ready' || state === 'checking') return null;
  const signedOut = state === 'signed-out';
  const repository = state === 'repository-unknown';
  const refresh = repository || state === 'unavailable';
  const open = failed || signedOut || (!refresh && (!id || !computerId));
  async function recover() {
    if (open) return onAccounts();
    setChecking(true);
    try {
      if (refresh) await api.request('chooseRepository', undefined);
      else if (computerId && id) await api.request('providerAccounts', {
        computerId, command: { action: 'check', provider: 'codex', accountId: id },
      });
    } catch { setFailed(true); }
    finally { setChecking(false); }
  }
  return <div className="exclusive-warning" role="status">
    <div>
      <strong>{signedOut ? `${label} is signed out` : repository ? 'Couldn’t verify this repository'
        : label ? `Couldn’t verify ${label} · Codex` : 'Couldn’t verify the required account'}</strong>
      <span>{offline ? 'Reconnect to your computer to check again.' : failed ? 'Check your sign-in in AI accounts.'
        : signedOut ? `Only ${label} · Codex can send here.` : repository ? 'Check the origin remote on your computer. Your draft is kept.'
        : 'Sending is paused until the account is verified.'}</span>
    </div>
    <button type="button" disabled={offline || checking} onClick={() => void recover()}>
      {checking ? 'Checking…' : signedOut ? `Sign in to ${label}` : open ? 'AI accounts' : repository ? 'Check repository' : 'Check account'}
    </button>
  </div>;
}
