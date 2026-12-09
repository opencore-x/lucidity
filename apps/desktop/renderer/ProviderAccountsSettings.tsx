import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, Play, Plus, RefreshCw } from 'lucide-react';
import { relayHandlesTokens, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand, type ProviderHealth, type RelayCapabilities } from '@lucidity/shared';
import { api, errorText } from './api';
import { LoginTerminal } from './LoginTerminal';
import { AddAccountDialog, type AddRequest } from './AddAccountDialog';
import { AccountDialog } from './AccountDialog';
import { AccountIdentity, ActivityLine, accountLabel, accountSource, activityText, hasToken, providerNames, providerTitles, relayTokenMessage, signInState, statusAttr, timeAgo, type Provider } from './providerAccountParts';

type SendAccountCommand = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

export function ProviderAccountsSettings({ computerId, computerName, connected, writable, connectionPending, connectionMessage, health, relay }: {
  computerId?: string; computerName: string; connected: boolean; writable: boolean; connectionPending: boolean;
  connectionMessage?: string; health?: Record<Provider, ProviderHealth>; relay?: RelayCapabilities;
}) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [relayBlocked, setRelayBlocked] = useState(false);
  const [provider, setProvider] = useState<Provider>('claude');
  const [dialog, setDialog] = useState<{ kind: 'add' } | { kind: 'account'; id: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activity, setActivity] = useState(''), [notice, setNotice] = useState('');
  const [tokenRelayStale, setTokenRelayStale] = useState(false);
  const [checkedAt, setCheckedAt] = useState<number | null>(null), [now, setNow] = useState(Date.now());
  const alive = useRef(true), working = useRef(false);
  const inspecting = useRef(false), requestVersion = useRef(0);
  const lastFailure = useRef(''), lastMethod = useRef<Record<string, 'signin' | 'token'>>({});
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 7000); return () => clearTimeout(timer); }, [notice]);
  const send = useCallback<SendAccountCommand>(async command => {
    if (working.current || !connected || !computerId) return null;
    requestVersion.current++;
    working.current = true; setBusy(true); setActivity(activityText(command) ?? '');
    try {
      const result = await api.request('providerAccounts', { computerId, command });
      if (!alive.current) return null;
      setView(result); setError('');
      if (command.action === 'saveToken') setNotice('Token saved. This account now signs in with it.');
      else if (command.action === 'clearToken') setNotice('Token removed.');
      return result;
    } catch (cause) {
      if (command.action === 'check' && alive.current) {
        const latest = await api.request('providerAccounts', { computerId, command: { action: 'list' } }).catch(() => null);
        if (latest && alive.current) setView(latest);
      }
      if (alive.current) {
        const message = errorText(cause);
        lastFailure.current = message;
        if (message === 'This action is not supported by the connected relay.') {
          // The relay is older than this app. A token command it does not know leaves everything else working.
          if (command.action === 'saveToken') { setTokenRelayStale(true); lastFailure.current = relayTokenMessage; setError(relayTokenMessage); }
          else { setRelayBlocked(true); setDialog(null); }
        } else setError(message);
      }
      return null;
    } finally { working.current = false; if (alive.current) { setBusy(false); setActivity(''); } }
  }, [computerId, connected]);
  const refreshSignIns = useCallback(async (reportError = false) => {
    if (inspecting.current || !connected || !computerId) return;
    inspecting.current = true;
    const version = requestVersion.current;
    setRefreshing(true);
    try {
      const result = await api.request('providerAccounts', { computerId, command: { action: 'list', inspectCurrent: true } });
      if (alive.current && version === requestVersion.current) {
        setView(result); setCheckedAt(Date.now());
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
  const active = accounts.find(account => account.id === view?.routing.defaults[provider]);
  const logins = [...new Map(view?.logins.filter(login => login.provider === provider).map(login => [login.accountId, login])).values()];
  const signingIn = (id: string) => logins.some(login => login.accountId === id && login.state === 'waiting');
  const tokenSupported = !!view?.tokenSupported;
  // The relay says up front whether it keeps token commands. One too old to say is found out by a rejection.
  const tokenBlocked = relayHandlesTokens(relay) === false || tokenRelayStale;
  const claude = provider === 'claude';
  const openError = (next: typeof dialog) => { setError(''); setDialog(next); };
  const startLogin = async (accountId: string, method: 'signin' | 'token' = 'signin') => {
    lastMethod.current[accountId] = method;
    setDialog(null);
    await send({ action: 'login', provider, accountId, ...(method === 'token' ? { method: 'token' as const } : {}) });
  };
  const makeDefault = (id: string) => view ? send({ action: 'route', revision: view.revision, routing: { ...view.routing, defaults: { ...view.routing.defaults, [provider]: id } } }) : Promise.resolve(null);
  const addAccount = async (request: AddRequest) => {
    if (!view) return false;
    const before = new Set(view.accounts.map(account => `${account.provider}:${account.id}`));
    const added = await send({ action: 'add', provider, label: request.label, ...(request.method === 'link' ? { directory: request.directory } : {}) });
    const account = added?.accounts.filter(item => item.provider === provider && !before.has(`${item.provider}:${item.id}`)).at(-1);
    if (!account) return false;
    if (request.method === 'link') { await send({ action: 'check', provider, accountId: account.id }); return true; }
    if (request.method === 'paste') {
      if (await send({ action: 'saveToken', accountId: account.id, token: request.token! })) return true;
      // A token that was not accepted should not leave an empty account behind.
      const reason = lastFailure.current;
      await send({ action: 'remove', provider, accountId: account.id });
      setError(reason);
      return false;
    }
    await startLogin(account.id, request.method === 'token' ? 'token' : 'signin');
    return true;
  };
  const tokenHolders = accounts.filter(hasToken).length;
  const needsSignIn = !!active && active.status !== 'signed-in';
  const activeState = active ? signInState(active, false, now) : undefined;
  const tokenProblem = !!active && claude && hasToken(active) && (needsSignIn || activeState?.tone === 'warn' || activeState?.tone === 'needed');
  const showCallout = !!active && !logins.some(login => login.state === 'waiting') && (needsSignIn || tokenProblem || (claude && tokenSupported && !tokenBlocked && tokenHolders === 0));
  const rulesFor = (id: string) => view?.routing.rules.filter(rule => rule.provider === provider && rule.accountId === id).length ?? 0;
  const shown = [active, ...accounts.filter(account => account.id !== active?.id)].filter((account): account is ProviderAccount => !!account);
  const nextName = `${providerNames[provider]} account ${accounts.length + 1}`;
  const profiles = view?.profiles?.filter(profile => profile.provider === provider) ?? [];
  const dialogAccount = dialog?.kind === 'account' ? accounts.find(account => account.id === dialog.id) : undefined;
  const loginName = (id: string) => { const account = accounts.find(item => item.id === id); return account ? accountLabel(account) : providerNames[provider]; };
  const runToken = (accountId: string) => <button className="run-command-button" data-recommended="true" disabled={disabled} onClick={() => void startLogin(accountId, 'token')}>
    <Play size={13} aria-hidden="true" />Run <code>claude setup-token</code></button>;
  return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    <div className="provider-accounts-header">
      <div className="provider-account-tabs" role="group" aria-label="AI provider">
        {(Object.keys(providerTitles) as Provider[]).map(item => <button key={item} type="button" disabled={busy && !!view} aria-pressed={provider === item} onClick={() => {
          if (provider === item) return;
          setProvider(item); setDialog(null);
        }}>{providerTitles[item]}</button>)}
      </div>
    </div>
    {relayBlocked && <p role="status" className="settings-message">Account changes require a relay update.</p>}
    {!dialog && error && <p role="alert" className="settings-error">{error}</p>}
    {!dialog && busy && activity && <ActivityLine text={activity} />}
    {notice && <p role="status" className="provider-account-notice">{notice}</p>}
    {!connected && <p role="status" className="settings-message">{connectionPending ? 'Checking connection…' : connectionMessage || 'Connect to your computer to see your accounts.'}</p>}
    {connected && !view && !error && !relayBlocked && <p role="status" className="settings-message">Loading accounts…</p>}
    {!view && connected && (error || relayBlocked) && <button className="quiet-button" disabled={busy} onClick={() => void load()}>Retry</button>}
    {view && active && <>
      {logins.map(login => <div key={login.id} role="status" className="provider-account-login" data-state={login.state}>
        <strong>{loginName(login.accountId)} sign-in</strong><p>{login.message}</p>
        {login.state === 'waiting' && lastMethod.current[login.accountId] === 'token' && <ol className="provider-account-steps">
          <li>Open the sign-in link below and approve it in your browser.</li>
          <li>Claude prints the token here and it is saved for you. You do not need to copy it.</li></ol>}
        {login.state === 'waiting' && login.output !== undefined && <LoginTerminal output={login.output} disabled={!connected || !writable || relayBlocked}
          onSubmit={async text => (await send({ action: 'input', loginId: login.id, data: text })) ?? (await new Promise(resolve => setTimeout(resolve, 400)), send({ action: 'input', loginId: login.id, data: text }))} />}
        {login.state === 'waiting' && <div className="provider-account-actions">
          {login.code && <span>Code <code>{login.code}</code></span>}
          {login.url && <a className="settings-link" href={login.url} target="_blank" rel="noreferrer">Open {claude ? 'Claude' : 'ChatGPT'} sign-in</a>}
          <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'cancel', loginId: login.id })}>Cancel sign-in</button>
        </div>}
        {['failed', 'expired'].includes(login.state) && <button className="quiet-button" disabled={disabled} onClick={() => void startLogin(login.accountId, lastMethod.current[login.accountId] ?? 'signin')}>Try sign-in again</button>}
      </div>)}
      <section className="provider-account-group" aria-label={`${providerTitles[provider]} accounts`}>
        <div className="provider-account-group-heading">
          <div>
            <h3>{providerNames[provider]} accounts</h3>
            <p>Sign in to more than one, for example work and personal, and choose which repositories use each.</p>
          </div>
          <div className="provider-account-actions">
            {refreshing ? <span className="provider-account-status" data-status="waiting" role="status">Checking sign-ins…</span>
              : checkedAt !== null && <span className="provider-account-sub provider-account-checked">Checked {timeAgo(checkedAt, now)}</span>}
            <button className="icon-button" aria-label="Refresh accounts" title="Refresh account sign-in" disabled={!connected || busy || refreshing}
              onClick={() => void refreshSignIns(true)}><RefreshCw size={15} aria-hidden="true" /></button>
            <button className="primary-button add-account-button" disabled={disabled} onClick={() => openError({ kind: 'add' })}><Plus size={14} aria-hidden="true" />Add account</button>
          </div>
        </div>
        <table className="provider-accounts-table" aria-busy={refreshing}>
          <thead><tr><th scope="col">Account</th><th scope="col">Sign-in</th><th scope="col">Used for</th><th scope="col"><span className="visually-hidden">Open</span></th></tr></thead>
          <tbody>{shown.map(account => {
            const state = signInState(account, signingIn(account.id), now);
            const rules = rulesFor(account.id), isDefault = account.id === active.id;
            return <tr key={account.id} onClick={() => openError({ kind: 'account', id: account.id })}>
              <td className="provider-account-copy">
                <button className="provider-account-open" aria-label={`Open ${providerNames[provider]} account ${accountLabel(account)}`}
                  onClick={event => { event.stopPropagation(); openError({ kind: 'account', id: account.id }); }}>{accountLabel(account)}</button>
                <span className="provider-account-details">
                  <span>{accountSource(account, computerName)}</span>
                  {account.identity && <AccountIdentity key={account.identity} identity={account.identity} />}
                  {account.status === 'signed-in' && account.plan && <span>{account.plan}</span>}
                </span>
              </td>
              <td><span className="provider-account-status" data-status={statusAttr(state)} role="status">{state.title}</span>
                {state.detail && <span className="provider-account-sub">{state.detail}</span>}</td>
              <td>{isDefault && <span className="provider-account-default">Default</span>}
                {rules > 0 && <span className="provider-account-sub">{rules} {rules === 1 ? 'assignment' : 'assignments'}</span>}
                {!isDefault && rules === 0 && <span className="provider-account-sub">Not assigned</span>}</td>
              <td className="provider-account-chevron"><ChevronRight size={16} aria-hidden="true" /></td>
            </tr>;
          })}</tbody>
        </table>
        {shown.length === 1 && <button className="provider-account-add-row" disabled={disabled} onClick={() => openError({ kind: 'add' })}>
          <Plus size={14} aria-hidden="true" />Add another {providerNames[provider]} account, for example a work account</button>}
      </section>
      {showCallout && <div className="provider-account-callout" data-needed={needsSignIn}>
        <div>
          <strong>{tokenProblem && activeState ? (activeState.tone === 'warn' ? `Your token ${activeState.detail?.replace('Token ', '')}` : activeState.title === 'Token expired' ? 'Your token has expired' : `Claude rejected the saved token on ${computerName}`) : needsSignIn ? `${providerNames[provider]} is not signed in on ${computerName}` : 'Stay signed in for a year'}</strong>
          <p>{claude && tokenSupported && tokenBlocked ? relayTokenMessage : tokenProblem ? 'Create a new one-year token, or paste one you already have. Browser sign-in also works.' : claude
            ? (tokenSupported ? 'Claude sign-ins expire every few weeks. This creates a one-year token on ' + computerName + ', saves it in the keychain and uses it from now on.' : 'Sign in from here, in a terminal on ' + computerName + '.')
            : 'Sign in to start using Codex.'}</p>
        </div>
        <div className="account-dialog-actions">
          {claude && tokenSupported && !tokenBlocked && runToken(active.id)}
          {(needsSignIn || tokenProblem || !tokenSupported) && (claude || active.id !== 'current') && <button className="run-command-button" disabled={disabled} onClick={() => void startLogin(active.id)}>
            {claude ? 'Sign in with your browser' : 'Sign in with ChatGPT'}</button>}
          {claude && tokenSupported && !tokenBlocked && (needsSignIn || tokenProblem) && <button className="run-command-button" disabled={disabled} onClick={() => openError({ kind: 'account', id: active.id })}>I already have a token</button>}
        </div>
      </div>}
      {dialog?.kind === 'add' && <AddAccountDialog provider={provider} computerName={computerName} suggestedName={nextName} profiles={profiles}
        tokenSupported={tokenSupported} tokenBlocked={tokenBlocked} busy={busy} activity={activity} error={error} onSubmit={addAccount} onClose={() => setDialog(null)} />}
      {dialogAccount && <AccountDialog account={dialogAccount} view={view} isDefault={dialogAccount.id === active.id} computerName={computerName}
        disabled={disabled} busy={busy} activity={activity} tokenBlocked={tokenBlocked} now={now} signingIn={signingIn(dialogAccount.id)} error={error} send={send} makeDefault={() => makeDefault(dialogAccount.id)}
        startLogin={method => void startLogin(dialogAccount.id, method)} onError={setError} onClose={() => setDialog(null)} />}
    </>}
  </section>;
}
