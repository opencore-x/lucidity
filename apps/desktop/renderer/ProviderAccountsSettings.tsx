import { useCallback, useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronRight, FolderOpen, LogIn, MoreHorizontal, Pencil, Play, Plus, RefreshCw, Terminal } from 'lucide-react';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand, type ProviderHealth } from '@lucidity/shared';
import { api, errorText } from './api';
import { Popover } from './Popover';
import { LoginTerminal } from './LoginTerminal';

type Provider = ProviderAccount['provider'];
const providerNames = { claude: 'Claude', codex: 'Codex' } as const;
const providerTitles = { claude: 'Claude Code', codex: 'Codex' } as const;
const claudeLoginCommand = 'claude auth login';
const statusLabels = { 'signed-in': 'Connected', 'sign-in-needed': 'Signed out', unknown: 'Status unavailable' } as const;
type SendAccountCommand = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

function maskEmails(value: string) {
  return value.replace(/[\p{L}\p{N}.!#$%&'*+/=?^_\x60{|}~+-]+@([\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*)/gu,
    (email, domain: string) => `${email[0]}•••@${domain}`);
}

function AccountIdentity({ identity }: { identity: string }) {
  const masked = maskEmails(identity);
  const [hovered, setHovered] = useState(false), [focused, setFocused] = useState(false);
  if (masked === identity) return <span>{identity}</span>;
  return <span className="provider-account-identity" tabIndex={0}
    onPointerEnter={event => setHovered(event.pointerType !== 'touch')}
    onPointerLeave={() => setHovered(false)}
    onFocus={event => setFocused(event.currentTarget.matches(':focus-visible'))}
    onBlur={() => setFocused(false)}>{hovered || focused ? identity : masked}</span>;
}

function accountLabel(account: ProviderAccount) {
  return account.source === 'current' && account.label === 'Current computer account' ? 'CLI' : maskEmails(account.label);
}

function AccountRow({ account, isDefault, signingIn, disabled, send, makeDefault }: {
  account: ProviderAccount; isDefault: boolean; signingIn: boolean; disabled: boolean; send: SendAccountCommand; makeDefault: () => Promise<ProviderAccountsView | null>;
}) {
  const { provider, id: accountId } = account;
  const current = account.source === 'current';
  const label = accountLabel(account);
  const status = signingIn ? 'Signing in…' : account.status === 'sign-in-needed' && account.identity ? 'Sign-in needed' : statusLabels[account.status];
  const [renaming, setRenaming] = useState(false);
  const edit = useRef<HTMLButtonElement>(null);
  const restoreFocus = useRef(false);
  useEffect(() => {
    if (isDefault && restoreFocus.current) {
      restoreFocus.current = false;
      edit.current?.focus();
    }
  }, [isDefault]);
  const closeRename = () => { setRenaming(false); edit.current?.focus(); };

  return <li className="provider-account">
    <div className="provider-account-row">
      <div className="provider-account-copy">
        <div className="provider-account-name"><strong>{label}</strong>{isDefault && <span className="provider-account-default">Default</span>}</div>
        {(account.identity || (account.status === 'signed-in' && account.plan)) && <div className="provider-account-details">
          {account.identity && <AccountIdentity key={account.identity} identity={account.identity} />}
          {account.status === 'signed-in' && account.plan && <span>{account.plan}</span>}
        </div>}
      </div>
      <div className="provider-account-actions">
        <span className="provider-account-status" data-status={signingIn ? 'waiting' : account.status} role="status">{status}</span>
        <button ref={edit} className="icon-button" aria-label={`Rename ${providerNames[provider]} account ${label}`} title="Rename account" aria-expanded={renaming}
          disabled={disabled} onClick={() => setRenaming(value => !value)}><Pencil size={14} aria-hidden="true" /></button>
        {(!current || !isDefault) && <Popover className="provider-account-menu" label={`Actions for ${providerNames[provider]} account ${label}`} trigger={<MoreHorizontal size={17} aria-hidden="true" />}>
          {close => <>
            {!isDefault && <button disabled={disabled} onClick={async () => {
              restoreFocus.current = true;
              close();
              if (!await makeDefault()) restoreFocus.current = false;
            }}>Make default</button>}
            {!current && <button disabled={disabled || signingIn} onClick={() => { close(); void send({ action: 'check', provider, accountId }); }}>Check sign-in</button>}
            {(!current || (provider === 'claude' && !isDefault && account.status !== 'signed-in')) &&
              <button disabled={disabled || signingIn} onClick={() => { close(); void send({ action: 'login', provider, accountId }); }}>
                {account.status === 'signed-in' ? 'Sign in again' : 'Sign in'}
              </button>}
            {!current && <button disabled={disabled || signingIn} onClick={() => {
              close();
              if (window.confirm('Disconnect this profile? Its credentials and conversations stay on the computer.'))
                void send({ action: 'remove', provider, accountId });
            }}>Disconnect</button>}
          </>}
        </Popover>}
      </div>
    </div>
    {renaming && <form className="provider-account-rename" onSubmit={async event => {
      event.preventDefault();
      const next = new FormData(event.currentTarget).get('label');
      if (typeof next !== 'string' || !next.trim()) return;
      if (next.trim() === account.label || await send({ action: 'rename', provider, accountId, label: next })) closeRename();
    }}>
      <label>Account name<input autoFocus name="label" aria-label={`${providerNames[provider]} account name`} defaultValue={account.label} maxLength={60} required disabled={disabled} /></label>
      <button className="quiet-button" type="submit" disabled={disabled}>Save name</button>
      <button className="quiet-button" type="button" onClick={closeRename}>Cancel</button>
    </form>}
  </li>;
}

const firstAccounts = ['first', 'second', 'third', 'fourth', 'fifth'];
function nextAccount(provider: Provider, count: number) {
  if (count === 0) return `your first ${providerNames[provider]} account`;
  const ordinal = firstAccounts[count];
  return ordinal ? `a ${ordinal} ${providerNames[provider]} account` : `another ${providerNames[provider]} account`;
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
        <div className="provider-account-copy"><strong>{rule.target}</strong><span>{providerNames[rule.provider]} · {maskEmails(view.accounts.find(a => a.provider === rule.provider && a.id === rule.accountId)?.label ?? 'Account unavailable')}</span></div>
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
          <label>Account<select value={assignment} onChange={event => setAssignment(event.target.value)}>{view.accounts.map(account => <option key={`${account.provider}:${account.id}`} value={`${account.provider}:${account.id}`}>{providerNames[account.provider]} · {accountLabel(account)}</option>)}</select></label>
          <button className="quiet-button" type="submit">Save assignment</button>
        </fieldset>
      </form>
    </div>
  </details>;
}

export function ProviderAccountsSettings({ computerId, computerName, connected, writable, connectionPending, connectionMessage, health }: {
  computerId?: string; computerName: string; connected: boolean; writable: boolean; connectionPending: boolean;
  connectionMessage?: string; health?: Record<Provider, ProviderHealth>;
}) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [relayBlocked, setRelayBlocked] = useState(false);
  const [provider, setProvider] = useState<Provider>('claude');
  const [label, setLabel] = useState(''), [directory, setDirectory] = useState('');
  const [adding, setAdding] = useState<'new' | 'existing' | null>(null);
  const [copyStatus, setCopyStatus] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  const alive = useRef(true), working = useRef(false);
  const inspecting = useRef(false), requestVersion = useRef(0);
  const formOpener = useRef<HTMLButtonElement>(null), accountName = useRef<HTMLInputElement>(null);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { if (adding) accountName.current?.focus(); }, [adding]);
  const send = useCallback<SendAccountCommand>(async command => {
    if (working.current || !connected || !computerId) return null;
    requestVersion.current++;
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
      if (alive.current) {
        const message = errorText(cause);
        if (message === 'This action is not supported by the connected relay.') {
          setRelayBlocked(true);
          setAdding(null);
        } else setError(message);
      }
      return null;
    } finally { working.current = false; if (alive.current) setBusy(false); }
  }, [computerId, connected]);
  const refreshSignIns = useCallback(async (reportError = false) => {
    if (inspecting.current || !connected || !computerId) return;
    inspecting.current = true;
    const version = requestVersion.current;
    setRefreshing(true);
    try {
      const result = await api.request('providerAccounts', { computerId, command: { action: 'list', inspectCurrent: true } });
      if (alive.current && version === requestVersion.current) {
        setView(result);
        if (reportError) setError('');
      }
    } catch (cause) {
      if (reportError && alive.current && version === requestVersion.current) setError(errorText(cause));
    } finally {
      inspecting.current = false;
      if (alive.current) setRefreshing(false);
    }
  }, [computerId, connected]);
  const load = useCallback(async () => { if (await send({ action: 'list' })) void refreshSignIns(); }, [send, refreshSignIns]);
  useEffect(() => { void load(); }, [load]);
  const waiting = connected && view?.logins.some(login => login.state === 'waiting');
  // Follow a running sign-in without going through send(): that flips `busy`, which disables and re-enables every button once a second.
  const follow = useCallback(async () => {
    if (working.current || !connected || !computerId) return;
    const version = requestVersion.current;
    try {
      const result = await api.request('providerAccounts', { computerId, command: { action: 'list' } });
      if (alive.current && !working.current && version === requestVersion.current) setView(result);
    } catch { /* the next tick retries */ }
  }, [computerId, connected]);
  useEffect(() => { if (!waiting) return; const timer = setInterval(() => void follow(), 1000); return () => clearInterval(timer); }, [waiting, follow]);
  const disabled = !view || !connected || !writable || busy || relayBlocked;
  const providerHealth = connected ? health?.[provider] : undefined;
  const accounts = (view?.accounts.filter(account => account.provider === provider) ?? []).map(account => {
    if (account.id !== 'current' || account.status !== 'unknown' || account.identity || providerHealth?.accountScoped ||
      view?.routing.defaults[provider] !== 'current' || providerHealth?.auth !== 'authenticated') return account;
    return { ...account, status: 'signed-in' as const };
  });
  const accountCount = accounts.filter(account => account.source !== 'current' || account.identity || account.status === 'signed-in').length;
  const next = nextAccount(provider, accountCount);
  const active = accounts.find(account => account.id === view?.routing.defaults[provider]);
  const logins = [...new Map(view?.logins.filter(login => login.provider === provider).map(login => [login.accountId, login])).values()];
  const signingIn = (id: string) => logins.some(login => login.accountId === id && login.state === 'waiting');
  const claudeCurrent = view?.accounts.find(account => account.provider === 'claude' && account.id === 'current');
  const recoverClaude = provider === 'claude' && !!active && active.status !== 'signed-in';
  const primaryLabel = provider === 'codex' ? 'Sign in with ChatGPT' : recoverClaude ? 'Open Claude Code sign-in' : 'Sign in to a new account';
  const primaryDescription = recoverClaude ? `Opens on ${computerName}.` : active ? `Add ${next}.` : 'Create a separate sign-in.';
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
        {(Object.keys(providerTitles) as Provider[]).map(item => <button key={item} type="button" disabled={busy && !!view} aria-pressed={provider === item} onClick={() => {
          if (provider === item) return;
          setProvider(item); setAdding(null); setLabel(''); setDirectory(''); setCopyStatus('');
        }}>{providerTitles[item]}</button>)}
      </div>
    </div>
    {relayBlocked && <p role="status" className="settings-message">Account changes require a relay update.</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
    <div className="provider-account-options">
        <button className="option-card option-card-emphasis provider-account-option-primary" disabled={disabled || (recoverClaude && !!active && signingIn(active.id))}
          aria-expanded={recoverClaude ? undefined : adding === 'new'} aria-controls={adding === 'new' ? 'provider-add-account' : undefined}
          onClick={event => {
            if (!recoverClaude) showForm('new', event.currentTarget);
            else if (active) void send({ action: 'login', provider, accountId: active.id });
          }}>
          <span className="option-card-icon"><PrimaryIcon size={38} strokeWidth={1.5} aria-hidden="true" /><ArrowRight size={18} aria-hidden="true" /></span>
          <span><strong>{primaryLabel}</strong><small>{primaryDescription}</small></span>
        </button>
        <button className={adding === 'existing' ? 'option-card option-card-emphasis' : 'option-card'} disabled={disabled} aria-expanded={adding === 'existing'}
          aria-controls={adding === 'existing' ? 'provider-add-account' : undefined} onClick={event => showForm('existing', event.currentTarget)}>
          <span className="option-card-icon"><FolderOpen size={38} strokeWidth={1.5} aria-hidden="true" /><Plus size={18} aria-hidden="true" /></span>
          <span><strong>Link a CLI profile</strong><small>Use a profile already signed in.</small></span>
        </button>
    </div>
    {!connected && <p role="status" className="settings-message">{connectionPending ? 'Checking connection…' : connectionMessage || 'Connect to your computer to see your accounts.'}</p>}
    {connected && !view && !error && !relayBlocked && <p role="status" className="settings-message">Loading accounts…</p>}
    {!view && connected && (error || relayBlocked) && <button className="quiet-button" disabled={busy} onClick={() => void load()}>Retry</button>}
    {view && active && <>
      {provider === 'claude' && view.tokenSupported && claudeCurrent && !signingIn('current') && <div className="provider-account-token">
        <strong>Stay signed in for a year</strong>
        {claudeCurrent.tokenExpiresAt
          ? <>
            <p>A one-year sign-in token is saved on {computerName}. It works until {new Date(claudeCurrent.tokenExpiresAt).toLocaleDateString(undefined, { day: 'numeric', month: 'long', year: 'numeric' })}.</p>
            <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'clearToken' })}>Remove token</button>
          </>
          : <>
            <p>Claude sign-ins expire every few weeks. This creates a one-year token on {computerName}, saves it in the keychain and uses it from now on.</p>
            <button className="run-command-button" disabled={disabled} onClick={() => void send({ action: 'login', provider: 'claude', accountId: 'current', method: 'token' })}>
              <Play size={13} aria-hidden="true" />Run <code>claude setup-token</code>
            </button>
          </>}
      </div>}
      {recoverClaude && active.source === 'current' && !signingIn(active.id) && <div className="provider-account-fallback">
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
        const account = result?.accounts.filter(item => item.provider === provider && !before.has(`${item.provider}:${item.id}`)).at(-1);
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
        {login.state === 'waiting' && login.output !== undefined && <LoginTerminal output={login.output} disabled={!connected || !writable || relayBlocked}
          onSubmit={async text => (await send({ action: 'input', loginId: login.id, data: text })) ?? (await new Promise(resolve => setTimeout(resolve, 400)), send({ action: 'input', loginId: login.id, data: text }))} />}
        {login.state === 'waiting' && <div className="provider-account-actions">
          {login.code && <span>Code <code>{login.code}</code></span>}
          {login.url && <a className="settings-link" href={login.url} target="_blank" rel="noreferrer">Open {providerNames[login.provider] === 'Claude' ? 'Claude' : 'ChatGPT'} sign-in</a>}
          <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'cancel', loginId: login.id })}>Cancel sign-in</button>
        </div>}
        {['failed', 'expired'].includes(login.state) && <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'login', provider, accountId: login.accountId })}>Try sign-in again</button>}
      </div>)}
      <section className="provider-account-group" aria-label={`${providerTitles[provider]} accounts`}>
        <div className="provider-account-group-heading">
          <h3>Accounts</h3>
          <div className="provider-account-actions">
            {refreshing && <span className="provider-account-status" data-status="waiting" role="status">Checking sign-ins…</span>}
            <button className="icon-button" aria-label="Refresh accounts" title="Refresh account sign-in" disabled={!connected || busy || refreshing}
              onClick={() => void refreshSignIns(true)}><RefreshCw size={15} aria-hidden="true" /></button>
          </div>
        </div>
        <ul>{[active, ...accounts.filter(account => account.id !== active.id)].map(renderAccount)}</ul>
      </section>
      <AccountAssignments view={view} disabled={disabled} send={send} onError={setError} />
    </>}
  </section>;
}
