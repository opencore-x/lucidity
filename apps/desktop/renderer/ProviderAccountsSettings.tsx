import { useCallback, useEffect, useRef, useState } from 'react';
import { assignProviderAccount, type ProviderAccountsView, type ProviderAccountCommand, type ProviderAccountRule } from '@lucidity/shared';
import { api, errorText } from './api';

export function ProviderAccountsSettings({ computerId, connected, writable }: { computerId: string; connected: boolean; writable: boolean }) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<'claude' | 'codex'>('codex');
  const [label, setLabel] = useState(''), [directory, setDirectory] = useState('');
  const [existing, setExisting] = useState(false), [adding, setAdding] = useState(false);
  const [target, setTarget] = useState(''), [scope, setScope] = useState<'organization' | 'repository'>('organization');
  const [assignment, setAssignment] = useState('codex:current');
  const alive = useRef(true), working = useRef(false);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  const send = useCallback(async (command: ProviderAccountCommand) => {
    if (working.current || !connected) return null;
    working.current = true; setBusy(true);
    try {
      const result = await api.request('providerAccounts', { computerId, command });
      if (!alive.current) return null;
      setView(result); setError('');
      return result;
    } catch (cause) { if (alive.current) setError(errorText(cause)); return null; }
    finally { working.current = false; if (alive.current) setBusy(false); }
  }, [computerId, connected]);
  useEffect(() => { void send({ action: 'list' }); }, [send]);
  const waiting = view?.logins.some(login => login.state === 'waiting');
  useEffect(() => { if (!waiting) return; const timer = setInterval(() => void send({ action: 'list' }), 2000); return () => clearInterval(timer); }, [waiting, send]);
  const disabled = !writable || busy;
  const route = (rules: ProviderAccountRule[]) => view && void send({ action: 'route', revision: view.revision, routing: { ...view.routing, rules } });
  return <section className="settings-section provider-account-settings">
    <h3>Connected accounts</h3>
    <p className="settings-section-description">Connect work and personal accounts on this computer. Each keeps its own sign-in and conversations.</p>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {!view && <p role="status">{busy ? 'Reading accounts…' : 'Account settings are unavailable. Update Lucidity on the paired computer if needed.'}</p>}
    <button className="settings-link" disabled={!connected || busy} onClick={() => void send({ action: 'list' })}>Refresh accounts</button>
    {view && <>
      {(['claude', 'codex'] as const).map(p => <fieldset key={p} disabled={disabled}>
        <legend>{p === 'claude' ? 'Claude' : 'Codex'}</legend>
        {view.accounts.filter(account => account.provider === p).map(account => <div className="provider-account" key={`${p}:${account.id}`}>
          <form onSubmit={e => { e.preventDefault(); const next = new FormData(e.currentTarget).get('label'); if (typeof next === 'string' && next.trim() !== account.label) void send({ action: 'rename', provider: p, accountId: account.id, label: next }); }}>
            <label>Account label<input name="label" aria-label={`${p} account label`} defaultValue={account.label} key={account.label} maxLength={60} required /></label>
            <button className="quiet-button" type="submit">Save label</button>
          </form>
          <p>{account.identity ?? (account.source === 'current' ? 'Existing terminal login' : 'Identity not checked')} · {account.status === 'signed-in' ? 'Signed in' : account.status === 'sign-in-needed' ? 'Sign-in needed' : 'Not checked'}</p>
          <div className="provider-account-actions">
            <button className="quiet-button" onClick={() => void send({ action: 'check', provider: p, accountId: account.id })}>Check sign-in</button>
            {account.id !== 'current' && <>
              <button className="quiet-button" onClick={() => void send({ action: 'login', provider: p, accountId: account.id })}>Sign in</button>
              <button className="quiet-button" onClick={() => { if (window.confirm('Disconnect this profile? Its native credentials and history will stay on the computer.')) void send({ action: 'remove', provider: p, accountId: account.id }); }}>Disconnect</button>
            </>}
          </div>
        </div>)}
        <label>Default {p === 'claude' ? 'Claude' : 'Codex'} account<select value={view.routing.defaults[p]} onChange={e => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [p]: e.target.value } } })}>{view.accounts.filter(a => a.provider === p).map(a => <option key={a.id} value={a.id}>{a.label}</option>)}</select></label>
      </fieldset>)}
      {view.logins.map(login => <div key={login.id} role="status" className="settings-message"><p>{login.message}</p>{login.code && <p>Code: <strong>{login.code}</strong></p>}{login.url && <a href={login.url} target="_blank" rel="noreferrer">Open provider sign-in</a>}{login.state === 'waiting' && <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'cancel', loginId: login.id })}>Cancel sign-in</button>}</div>)}
      <button className="quiet-button" disabled={disabled} onClick={() => setAdding(!adding)}>{adding ? 'Close add account' : 'Add account'}</button>
      {adding && <form onSubmit={async e => {
        e.preventDefault(); const before = new Set(view.accounts.map(a => `${a.provider}:${a.id}`));
        const result = await send({ action: 'add', provider, label, ...(existing ? { directory } : {}) });
        const account = result?.accounts.find(a => !before.has(`${a.provider}:${a.id}`));
        if (account) { setAdding(false); setLabel(''); setDirectory(''); await send({ action: existing ? 'check' : 'login', provider, accountId: account.id }); }
      }}><fieldset disabled={disabled}>
        <label>Provider<select value={provider} onChange={e => setProvider(e.target.value as typeof provider)}><option value="codex">Codex</option><option value="claude">Claude</option></select></label>
        <label>Label<input value={label} onChange={e => setLabel(e.target.value)} placeholder="Work, Personal, Client A" required maxLength={60} /></label>
        <label><input type="checkbox" checked={existing} onChange={e => setExisting(e.target.checked)} />Connect an existing profile folder</label>
        {existing && <label>Folder on paired computer<input required value={directory} onChange={e => setDirectory(e.target.value)} placeholder="/path/to/provider-profile" /></label>}
        <button className="quiet-button" type="submit">{existing ? 'Connect profile' : 'Continue to sign-in'}</button>
      </fieldset></form>}
      <h3>Organization assignments</h3>
      <p className="settings-section-description">A repository override wins over its organization, then the default applies. Assigned work pauses if its account is unavailable. It never switches to a personal account automatically.</p>
      {view.routing.rules.map((rule, index) => <div className="provider-account-rule" key={`${rule.provider}:${rule.scope}:${rule.target}`}><span>{rule.target} → {rule.provider} / {view.accounts.find(a => a.provider === rule.provider && a.id === rule.accountId)?.label}</span><button className="quiet-button" disabled={disabled} onClick={() => route(view.routing.rules.filter((_, i) => i !== index))}>Remove assignment</button></div>)}
      <form onSubmit={e => { e.preventDefault(); const [p, id] = assignment.split(':'); try { void send(assignProviderAccount(view, { scope, target, provider: p as 'claude' | 'codex', accountId: id! })); } catch (cause) { setError(errorText(cause)); } }}><fieldset disabled={disabled}>
        <label>Apply to<select value={scope} onChange={e => setScope(e.target.value as typeof scope)}><option value="organization">Organization</option><option value="repository">One repository</option></select></label>
        <label>{scope === 'organization' ? 'Git host and organization' : 'Repository'}<input value={target} onChange={e => setTarget(e.target.value)} placeholder={scope === 'organization' ? 'github.com/flowbi' : 'github.com/flowbi/app'} required /></label>
        <label>Account<select value={assignment} onChange={e => setAssignment(e.target.value)}>{view.accounts.map(a => <option key={`${a.provider}:${a.id}`} value={`${a.provider}:${a.id}`}>{a.provider} / {a.label}</option>)}</select></label>
        <button className="quiet-button" type="submit">Save assignment</button>
      </fieldset></form>
    </>}
  </section>;
}
