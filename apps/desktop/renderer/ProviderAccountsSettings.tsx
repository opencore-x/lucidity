import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Plus, RefreshCw } from 'lucide-react';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';
import { api, errorText } from './api';

type Provider = ProviderAccount['provider'];
const providerNames = { claude: 'Claude', codex: 'Codex' } as const;
const statusLabels = { 'signed-in': 'Signed in', 'sign-in-needed': 'Sign-in needed', unknown: 'Sign-in not checked' } as const;
type SendAccountCommand = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

function AccountRow({ account, isDefault, signingIn, disabled, send, makeDefault }: {
  account: ProviderAccount; isDefault: boolean; signingIn: boolean; disabled: boolean; send: SendAccountCommand; makeDefault: () => Promise<ProviderAccountsView | null>;
}) {
  const { provider, id: accountId } = account;
  const name = providerNames[provider];
  const current = account.source === 'current';
  const check = () => void send({ action: 'check', provider, accountId });
  const manage = useRef<HTMLElement>(null);

  return <li className="provider-account">
    <div className="provider-account-row">
      <div className="provider-account-copy">
        <div className="provider-account-name"><strong>{account.label}</strong>{isDefault && <span className="provider-account-default">Default</span>}</div>
        <span>{account.identity ?? (current ? 'Uses the sign-in from your computer’s terminal' : account.source === 'existing' ? 'Existing profile folder' : 'Separate account profile')}</span>
      </div>
      <div className="provider-account-actions">
        <span className="provider-account-status" data-status={signingIn ? 'waiting' : account.status}>{signingIn ? 'Signing in…' : statusLabels[account.status]}</span>
        {!signingIn && account.status !== 'signed-in' && (current
          ? <button className="quiet-button" disabled={disabled} onClick={check} aria-label={`Check sign-in for ${name} account ${account.label}`}>Check sign-in</button>
          : <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'login', provider, accountId })} aria-label={`Sign in to ${name} account ${account.label}`}>Sign in</button>)}
      </div>
    </div>
    {current && account.status === 'sign-in-needed' && <p className="provider-account-hint">Sign in to {name} on your paired computer, then check again here.</p>}
    <details className="provider-account-manage">
      <summary ref={manage} aria-label={`Manage ${name} account ${account.label}`}><ChevronRight size={14} aria-hidden="true" />Manage account</summary>
      <div className="provider-account-management">
        <form className="provider-account-rename" onSubmit={event => {
          event.preventDefault();
          const next = new FormData(event.currentTarget).get('label');
          if (typeof next === 'string' && next.trim() && next.trim() !== account.label)
            void send({ action: 'rename', provider, accountId, label: next });
        }}>
          <label>Account name<input name="label" aria-label={`${name} account name`} defaultValue={account.label} key={account.label} maxLength={60} required disabled={disabled} /></label>
          <button className="quiet-button" type="submit" disabled={disabled}>Save name</button>
        </form>
        <div className="provider-account-actions">
          {!isDefault && <button className="quiet-button" disabled={disabled} onClick={async () => { if (await makeDefault()) manage.current?.focus(); }}>Make default</button>}
          {(!current || account.status === 'signed-in') && <button className="quiet-button" disabled={disabled || signingIn} onClick={check}>Check sign-in</button>}
          {!current && <>
            {account.status === 'signed-in' && <button className="quiet-button" disabled={disabled || signingIn} onClick={() => void send({ action: 'login', provider, accountId })}>Sign in again</button>}
            <button className="quiet-button" disabled={disabled || signingIn} onClick={() => {
              if (window.confirm('Disconnect this profile? Its credentials and conversations stay on the computer.'))
                void send({ action: 'remove', provider, accountId });
            }}>Disconnect</button>
          </>}
        </div>
      </div>
    </details>
  </li>;
}

function AccountAssignments({ view, disabled, send, onError }: {
  view: ProviderAccountsView; disabled: boolean; send: SendAccountCommand; onError: (message: string) => void;
}) {
  const [target, setTarget] = useState('');
  const [scope, setScope] = useState<'organization' | 'repository'>('organization');
  const [assignment, setAssignment] = useState('codex:current');
  const { rules } = view.routing;
  return <details className="provider-account-assignments">
    <summary>
      <ChevronRight size={16} aria-hidden="true" />
      <span className="provider-account-assignment-copy">
        <span>Assign accounts to repositories</span>
        <small>Use your work account for work repositories and your personal account for side projects.</small>
      </span>
      {rules.length > 0 && <span className="provider-account-count">{rules.length}</span>}
    </summary>
    <div className="provider-account-assignment-content">
      <p className="settings-section-description">Unassigned repositories use the default account. A repository assignment overrides its organization’s assignment. Work pauses if the assigned account is unavailable.</p>
      {rules.map(rule => <div className="provider-account-rule" key={`${rule.provider}:${rule.scope}:${rule.target}`}>
        <div className="provider-account-copy"><strong>{rule.target}</strong><span>{providerNames[rule.provider]} · {view.accounts.find(a => a.provider === rule.provider && a.id === rule.accountId)?.label ?? 'Account unavailable'}</span></div>
        <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, rules: rules.filter(item => item !== rule) } })}>Remove assignment</button>
      </div>)}
      <form onSubmit={async event => {
        event.preventDefault();
        const [provider, accountId] = assignment.split(':');
        try {
          if (await send(assignProviderAccount(view, { scope, target, provider: provider as Provider, accountId: accountId! }))) setTarget('');
        } catch (cause) { onError(errorText(cause)); }
      }}>
        <fieldset className="provider-account-form" disabled={disabled}>
          <label>Apply to<select value={scope} onChange={event => setScope(event.target.value as typeof scope)}><option value="organization">Organization</option><option value="repository">One repository</option></select></label>
          <label>{scope === 'organization' ? 'Git host and organization' : 'Repository'}<input value={target} onChange={event => setTarget(event.target.value)} placeholder={scope === 'organization' ? 'github.com/acme' : 'github.com/acme/app'} required /></label>
          <label>Account<select value={assignment} onChange={event => setAssignment(event.target.value)}>{view.accounts.map(account => <option key={`${account.provider}:${account.id}`} value={`${account.provider}:${account.id}`}>{providerNames[account.provider]} · {account.label}</option>)}</select></label>
          <button className="quiet-button" type="submit">Save assignment</button>
        </fieldset>
      </form>
    </div>
  </details>;
}

export function ProviderAccountsSettings({ computerId, connected, writable }: { computerId: string; connected: boolean; writable: boolean }) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<Provider>('codex');
  const [label, setLabel] = useState(''), [directory, setDirectory] = useState('');
  const [existing, setExisting] = useState(false), [adding, setAdding] = useState(false);
  const alive = useRef(true), working = useRef(false);
  const addButton = useRef<HTMLButtonElement>(null), addProvider = useRef<HTMLSelectElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (adding) addProvider.current?.focus(); }, [adding]);
  const send = useCallback<SendAccountCommand>(async command => {
    if (working.current || !connected) return null;
    working.current = true; setBusy(true);
    try {
      const result = await api.request('providerAccounts', { computerId, command });
      if (!alive.current) return null;
      setView(result); setError('');
      return result;
    } catch (cause) {
      if (command.action === 'check' && alive.current) {
        const latest = await api.request('providerAccounts', { computerId, command: { action: 'list' } }).catch(() => null);
        if (latest && alive.current) setView(latest);
      }
      if (alive.current) setError(errorText(cause));
      return null;
    } finally { working.current = false; if (alive.current) setBusy(false); }
  }, [computerId, connected]);
  useEffect(() => { void send({ action: 'list' }); }, [send]);
  const waiting = view?.logins.some(login => login.state === 'waiting');
  useEffect(() => { if (!waiting) return; const timer = setInterval(() => void send({ action: 'list' }), 2000); return () => clearInterval(timer); }, [waiting, send]);
  const disabled = !connected || !writable || busy;
  return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    <div className="provider-accounts-header">
      <div className="provider-account-actions">
        <button className="icon-button toolbar-icon-button" aria-label="Refresh accounts" title="Refresh accounts" disabled={!connected || busy} onClick={() => void send({ action: 'list' })}><RefreshCw size={15} /></button>
        {view && <button ref={addButton} className="primary-button" aria-expanded={adding} aria-controls={adding ? 'provider-add-account' : undefined}
          disabled={disabled} onClick={() => setAdding(!adding)}><Plus size={15} aria-hidden="true" />Add account</button>}
      </div>
    </div>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {!view && !error && <p role="status" className="settings-message">{connected ? 'Loading accounts…' : 'Reconnect to your paired computer to see your accounts.'}</p>}
    {view && <>
      {adding && <form id="provider-add-account" className="provider-add-account" onSubmit={async event => {
        event.preventDefault();
        const before = new Set(view.accounts.map(account => `${account.provider}:${account.id}`));
        const result = await send({ action: 'add', provider, label, ...(existing ? { directory } : {}) });
        const account = result?.accounts.find(item => !before.has(`${item.provider}:${item.id}`));
        if (account) {
          setAdding(false); setLabel(''); setDirectory(''); setExisting(false);
          await send({ action: existing ? 'check' : 'login', provider, accountId: account.id });
        }
      }}>
        <fieldset className="provider-account-form" disabled={disabled}>
          <legend>Add an account</legend>
          <label>Provider<select ref={addProvider} value={provider} onChange={event => setProvider(event.target.value as Provider)}><option value="codex">Codex</option><option value="claude">Claude</option></select></label>
          <label>Account name<input value={label} onChange={event => setLabel(event.target.value)} placeholder="Work or Personal" required maxLength={60} /></label>
          <label className="provider-account-checkbox"><input type="checkbox" checked={existing} onChange={event => setExisting(event.target.checked)} />Use an existing profile folder</label>
          {existing && <label>Folder on paired computer<input required value={directory} onChange={event => setDirectory(event.target.value)} placeholder="/path/to/provider-profile" /></label>}
          <div className="provider-account-actions">
            <button className="primary-button" type="submit">{existing ? 'Connect profile' : 'Continue to sign-in'}</button>
            <button className="quiet-button" type="button" onClick={() => { setAdding(false); addButton.current?.focus(); }}>Cancel</button>
          </div>
        </fieldset>
      </form>}
      {view.logins.map(login => <div key={login.id} role="status" className="provider-account-login">
        <strong>{providerNames[login.provider]} sign-in</strong><p>{login.message}</p>
        {login.state === 'waiting' && <div className="provider-account-actions">
          {login.code && <span>Code <code>{login.code}</code></span>}
          {login.url && <a className="settings-link" href={login.url} target="_blank" rel="noreferrer">Open provider sign-in</a>}
          <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'cancel', loginId: login.id })}>Cancel sign-in</button>
        </div>}
      </div>)}
      <AccountAssignments view={view} disabled={disabled} send={send} onError={setError} />
      {(Object.keys(providerNames) as Provider[]).map(p => {
        const name = providerNames[p], accounts = view.accounts.filter(account => account.provider === p);
        return <section className="provider-account-group" key={p} aria-labelledby={`provider-heading-${p}`}>
          <h3 id={`provider-heading-${p}`}>{name}</h3>
          <ul>{accounts.map(account => <AccountRow key={account.id} account={account} isDefault={view.routing.defaults[p] === account.id}
            makeDefault={() => send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [p]: account.id } } })}
            signingIn={view.logins.some(login => login.provider === p && login.accountId === account.id && login.state === 'waiting')} disabled={disabled} send={send} />)}</ul>
        </section>;
      })}
    </>}
  </section>;
}
