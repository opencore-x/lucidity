import { LockKeyhole } from 'lucide-react';
import { useState } from 'react';
import type { ExclusiveAccount } from '../src/exclusiveAccount';
import { api } from './api';
import './exclusiveAccount.css';

export function AccountPin({ account, onModels }: { account: ExclusiveAccount; onModels: () => void }) {
  if (!account.id && (account.state === 'checking' || account.state === 'unavailable')) return null;
  const text = account.label ? `${account.state === 'ready' || account.state === 'checking' ? 'Using' : 'Required:'} ${account.label} · Codex`
    : account.state === 'conflict' ? 'Account conflict' : account.state === 'checking' ? 'Checking account…' : 'Account required';
  const content = <><LockKeyhole size={13} aria-hidden /><span>{text}</span></>;
  return !account.id || account.state === 'conflict'
    ? <span className="exclusive-pin" title={text}>{content}</span>
    : <button className="exclusive-pin" type="button" title={text} onClick={onModels}>{content}</button>;
}

export function AccountRecovery({ account, computerId, offline, onAccounts, creating, onNew }: {
  account: ExclusiveAccount; computerId?: string; offline: boolean; onAccounts: () => void;
  creating: boolean; onNew: () => void;
}) {
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);
  const { state, label, id } = account;
  if (state === 'ready' || state === 'checking') return null;
  if (state === 'conflict') return <div className="exclusive-warning" role="status">
    <div>
      <strong>{label ? 'This conversation is pinned to a different account' : 'The pinned account can’t run here'}</strong>
      <span>Start a new conversation in a new worktree. Your draft stays here.</span>
    </div>
    <button type="button" disabled={offline || creating} onClick={onNew}>New worktree</button>
  </div>;
  if (state === 'unavailable') return <div className="route-retry" role="status">
    {offline ? 'Waiting for your computer…' : 'Retrying connection to your computer…'}
  </div>;
  const signedOut = state === 'signed-out';
  const repository = state === 'repository-unknown';
  const refresh = repository;
  const open = !refresh && (failed || signedOut || !id || !computerId);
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
      <span>{offline ? 'Reconnect to your computer to check again.' : failed ? (refresh ? 'Check the connection to your computer and try again.' : 'Check your sign-in in AI accounts.')
        : signedOut ? `Only ${label} · Codex can send here.` : repository ? 'Check the origin remote on your computer. Your draft is kept.'
        : 'Sending is paused until the account is verified.'}</span>
    </div>
    <button type="button" disabled={offline || checking} onClick={() => void recover()}>
      {checking ? 'Checking…' : signedOut ? `Sign in to ${label}` : open ? 'AI accounts' : repository ? 'Check repository' : 'Check account'}
    </button>
  </div>;
}
