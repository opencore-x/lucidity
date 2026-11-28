import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, FolderOpen, LogIn, Plus, RefreshCw, Terminal } from 'lucide-react';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand } from '@lucidity/shared';
import { api, errorText } from './api';

type Provider = ProviderAccount['provider'];
const providerNames = { claude: 'Claude', codex: 'Codex' } as const;
const providerTitles = { claude: 'Claude Code', codex: 'Codex' } as const;
const claudeLoginCommand = 'claude auth login';
const statusLabels = { 'signed-in': 'Connected', 'sign-in-needed': 'Signed out', unknown: 'Sign-in not checked' } as const;
type SendAccountCommand = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

function AccountRow({ account, isDefault, signingIn, disabled, send, makeDefault }: {
  account: ProviderAccount; isDefault: boolean; signingIn: boolean; disabled: boolean; send: SendAccountCommand; makeDefault: () => Promise<ProviderAccountsView | null>;
}) {
  const { provider, id: accountId } = account;
  const name = providerNames[provider];
  const current = account.source === 'current';
  const status = signingIn ? 'Signing in…' : account.status === 'sign-in-needed' && account.identity ? 'Sign-in needed' : statusLabels[account.status];
  const check = () => void send({ action: 'check', provider, accountId });
  const manage = useRef<HTMLElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (isDefault && restoreFocus.current) {
      restoreFocus.current = false;
      manage.current?.focus();
    }
  }, [isDefault]);

  return <li className="provider-account">
    <div className="provider-account-row">
      <div className="provider-account-copy">
        <div className="provider-account-name"><strong>{account.status === 'signed-in' && account.identity ? account.identity : account.label}</strong>{isDefault && <span className="provider-account-default">Default</span>}</div>
        {account.status === 'signed-in' && account.identity
          ? <span>{[account.label, account.plan].filter(Boolean).join(' · ')}</span>
          : <span>{account.identity ? `Last connected as ${account.identity}` : current ? 'Uses your computer’s terminal sign-in' : account.source === 'existing' ? 'Connected profile folder' : 'Separate account profile'}</span>}
      </div>
      <div className="provider-account-actions">
        <span className="provider-account-status" data-status={signingIn ? 'waiting' : account.status} role="status">{status}</span>
        <button className="quiet-button provider-account-refresh" disabled={disabled || signingIn} onClick={check} aria-label={`Check sign-in for ${name} account ${account.label}`}>
          <RefreshCw size={13} aria-hidden="true" />{account.status === 'signed-in' ? 'Refresh' : 'Check sign-in'}
        </button>
      </div>
    </div>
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
          {!isDefault && <button className="quiet-button" disabled={disabled} onClick={async () => {
            restoreFocus.current = true;
            if (!await makeDefault()) restoreFocus.current = false;
          }}>Make default</button>}
          {current && provider === 'claude' && !isDefault && account.status !== 'signed-in' && <button className="quiet-button" disabled={disabled || signingIn} onClick={() => void send({ action: 'login', provider, accountId })}>Open Claude Code sign-in</button>}
          {!current && <>
            <button className="quiet-button" disabled={disabled || signingIn} onClick={() => void send({ action: 'login', provider, accountId })}>{account.status === 'signed-in' ? 'Sign in again' : 'Sign in'}</button>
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

export function ProviderAccountsSettings({ computerId, computerName, connected, writable }: {
  computerId: string; computerName: string; connected: boolean; writable: boolean;
}) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [provider, setProvider] = useState<Provider>('claude');
  const [label, setLabel] = useState(''), [directory, setDirectory] = useState('');
  const [adding, setAdding] = useState<'new' | 'existing' | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const alive = useRef(true), working = useRef(false);
  const formOpener = useRef<HTMLButtonElement>(null), accountName = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (adding) accountName.current?.focus(); }, [adding]);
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
  const waiting = connected && view?.logins.some(login => login.state === 'waiting');
  useEffect(() => { if (!waiting) return; const timer = setInterval(() => void send({ action: 'list' }), 2000); return () => clearInterval(timer); }, [waiting, send]);
  const disabled = !connected || !writable || busy;
  const accounts = view?.accounts.filter(account => account.provider === provider) ?? [];
  const active = accounts.find(account => account.id === view?.routing.defaults[provider]);
  const logins = [...new Map(view?.logins.filter(login => login.provider === provider).map(login => [login.accountId, login])).values()];
  const signingIn = (id: string) => logins.some(login => login.accountId === id && login.state === 'waiting');
  const recoverClaude = provider === 'claude' && active && active.status !== 'signed-in';
  const primaryLabel = provider === 'codex' ? 'Sign in with ChatGPT' : recoverClaude ? 'Open Claude Code sign-in' : 'Add Claude account';
  const PrimaryIcon = provider === 'claude' ? Terminal : LogIn;
  const closeForm = () => {
    setAdding(null); setLabel(''); setDirectory('');
    formOpener.current?.focus();
  };
  const showForm = (mode: NonNullable<typeof adding>, opener: HTMLButtonElement) => {
    if (adding === mode) { closeForm(); return; }
    formOpener.current = opener;
    setAdding(mode);
  };
  const renderAccount = (account: ProviderAccount) => <AccountRow key={`${account.provider}:${account.id}`} account={account} isDefault={account.id === active?.id}
    makeDefault={() => view ? send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [provider]: account.id } } }) : Promise.resolve(null)}
    signingIn={signingIn(account.id)} disabled={disabled} send={send} />;
  return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    <div className="provider-accounts-header">
      <div className="provider-account-tabs" role="group" aria-label="AI provider">
        {(Object.keys(providerTitles) as Provider[]).map(item => <button key={item} type="button" disabled={busy} aria-pressed={provider === item} onClick={() => {
          if (provider === item) return;
          setProvider(item); setAdding(null); setLabel(''); setDirectory(''); setCopyStatus('');
        }}>{providerTitles[item]}</button>)}
      </div>
      <button className="icon-button toolbar-icon-button" aria-label="Refresh accounts" title="Refresh accounts" disabled={!connected || busy} onClick={() => void send({ action: 'list' })}><RefreshCw size={15} aria-hidden="true" /></button>
    </div>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {!view && !error && <p role="status" className="settings-message">{connected ? 'Loading accounts…' : 'Reconnect to your paired computer to see your accounts.'}</p>}
    {view && active && <>
      <section className="provider-account-group" aria-label={`${providerTitles[provider]} default account`}>
        <ul>{[active, ...accounts.filter(account => account.id !== active.id)].map(renderAccount)}</ul>
      </section>
      <div className="provider-account-options">
        <button className="provider-account-option provider-account-option-primary" disabled={disabled || (!!recoverClaude && signingIn(active.id))}
          aria-expanded={recoverClaude ? undefined : adding === 'new'} aria-controls={adding === 'new' ? 'provider-add-account' : undefined}
          onClick={event => recoverClaude ? void send({ action: 'login', provider, accountId: active.id }) : showForm('new', event.currentTarget)}>
          <span className="provider-account-option-icon"><PrimaryIcon size={26} strokeWidth={1.6} aria-hidden="true" /><ArrowRight size={15} aria-hidden="true" /></span>
          <span><strong>{primaryLabel}</strong><small>{provider === 'codex' ? 'Use your ChatGPT account.' : recoverClaude ? `Opens on ${computerName}.` : 'Sign in to a separate profile.'}</small></span>
        </button>
        <button className="provider-account-option" disabled={disabled} aria-expanded={adding === 'existing'}
          aria-controls={adding === 'existing' ? 'provider-add-account' : undefined} onClick={event => showForm('existing', event.currentTarget)}>
          <span className="provider-account-option-icon"><FolderOpen size={26} strokeWidth={1.6} aria-hidden="true" /><Plus size={15} aria-hidden="true" /></span>
          <span><strong>Connect another profile</strong><small>Use a profile already on {computerName}.</small></span>
        </button>
      </div>
      {recoverClaude && active.source === 'current' && <div className="provider-account-fallback">
        <span>To sign in from Terminal on {computerName}, run <code>{claudeLoginCommand}</code>, then check sign-in here.</span>
        <button className="quiet-button" disabled={!connected} onClick={() => void navigator.clipboard.writeText(claudeLoginCommand).then(
          () => setCopyStatus('Command copied.'), () => setCopyStatus('Select the command to copy it.')
        )}>Copy command</button>
        <span role="status">{copyStatus}</span>
      </div>}
      {adding && <form id="provider-add-account" className="provider-add-account" onSubmit={async event => {
        event.preventDefault();
        const existing = adding === 'existing';
        const before = new Set(view.accounts.map(account => `${account.provider}:${account.id}`));
        const result = await send({ action: 'add', provider, label, ...(existing ? { directory } : {}) });
        const account = result?.accounts.find(item => !before.has(`${item.provider}:${item.id}`));
        if (account) {
          closeForm();
          await send({ action: existing ? 'check' : 'login', provider, accountId: account.id });
        }
      }}>
        <fieldset className="provider-account-form" disabled={disabled}>
          <legend>{adding === 'existing' ? 'Connect a local profile' : `Add a ${providerNames[provider]} account`}</legend>
          <label>Account name<input ref={accountName} value={label} onChange={event => setLabel(event.target.value)} placeholder="Work or Personal" required maxLength={60} /></label>
          {adding === 'existing' && <label>Profile folder on {computerName}<input required value={directory} onChange={event => setDirectory(event.target.value)} placeholder="/path/to/provider-profile" /></label>}
          <div className="provider-account-actions">
            <button className="primary-button" type="submit">{adding === 'existing' ? 'Connect profile' : 'Continue to sign-in'}</button>
            <button className="quiet-button" type="button" onClick={closeForm}>Cancel</button>
          </div>
        </fieldset>
      </form>}
      {logins.map(login => <div key={login.id} role="status" className="provider-account-login" data-state={login.state}>
        <strong>{providerNames[login.provider]} sign-in</strong><p>{login.message}</p>
        {login.state === 'waiting' && <div className="provider-account-actions">
          {login.code && <span>Code <code>{login.code}</code></span>}
          {login.url && <a className="settings-link" href={login.url} target="_blank" rel="noreferrer">Open ChatGPT sign-in</a>}
          <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'cancel', loginId: login.id })}>Cancel sign-in</button>
        </div>}
        {['failed', 'expired'].includes(login.state) && <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'login', provider, accountId: login.accountId })}>Try sign-in again</button>}
      </div>)}
      <AccountAssignments view={view} disabled={disabled} send={send} onError={setError} />
    </>}
  </section>;
}
