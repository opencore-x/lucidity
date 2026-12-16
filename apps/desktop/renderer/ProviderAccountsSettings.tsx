import { useCallback, useEffect, useRef, useState } from 'react';
import { MoreHorizontal, Play, Plus, RefreshCw } from 'lucide-react';
import { relayHandlesTokens, relayKeepsProviderAction, type ProviderAccount, type ProviderAccountsView, type ProviderAccountCommand, type ProviderHealth, type RelayCapabilities } from '@lucidity/shared';
import { api, errorText } from './api';
import { ProviderSignIn, loginMethod, signInCommand, type SignInMethod } from './ProviderSignIn';
import { AddProviderProfile, PasteProviderToken } from './ProviderAccountForms';
import { AccountDialog } from './AccountDialog';
import { Popover } from './Popover';
import { ActivityLine, accountLabel, accountSource, activityText, maskEmails, providerNames, providerTitles, relayTokenMessage, signInState, statusAttr, timeAgo, type Provider } from './providerAccountParts';

type SendAccountCommand = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

export function ProviderAccountsSettings({ computerId, computerName, connected, writable, connectionPending, connectionMessage, health, relay }: {
  computerId?: string; computerName: string; connected: boolean; writable: boolean; connectionPending: boolean;
  connectionMessage?: string; health?: Record<Provider, ProviderHealth>; relay?: RelayCapabilities;
}) {
  const [view, setView] = useState<ProviderAccountsView | null>(null);
  const [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [relayBlocked, setRelayBlocked] = useState(false);
  const [provider, setProvider] = useState<Provider>('claude');
  const [dialog, setDialog] = useState<{ kind: 'add' | 'link' } | { kind: 'account' | 'paste'; id: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [activity, setActivity] = useState(''), [notice, setNotice] = useState('');
  const [tokenRelayStale, setTokenRelayStale] = useState(false);
  const [deviceMethods, setDeviceMethods] = useState<Record<string, boolean>>({});
  const [dismissedLogin, setDismissedLogin] = useState<string>();
  const [checkedAt, setCheckedAt] = useState<number | null>(null), [now, setNow] = useState(Date.now());
  const alive = useRef(true), working = useRef(false);
  const inspecting = useRef(false), requestVersion = useRef(0);
  const lastMethod = useRef<Record<string, SignInMethod>>({});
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
        if (message === 'This action is not supported by the connected relay.') {
          // The relay is older than this app. A token command it does not know leaves everything else working.
          if (command.action === 'saveToken') { setTokenRelayStale(true); setError(relayTokenMessage); }
          else if (command.action === 'loginCli') setError('Update the relay to run Codex CLI sign-in.');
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
  const preferredMethod: SignInMethod = claude ? 'signin' : 'cli';
  const cliBlocked = !view?.codexCliLogin ? 'Update Lucidity on the paired computer to use Codex CLI sign-in.'
    : relayKeepsProviderAction(relay, 'loginCli') !== true ? 'Update the relay to use Codex CLI sign-in.' : '';
  const startLogin = async (accountId: string, method: SignInMethod = preferredMethod) => {
    if (method === 'cli' && (claude || cliBlocked)) return;
    lastMethod.current[`${provider}:${accountId}`] = method;
    setDialog(null);
    await send(method === 'cli' ? { action: 'loginCli', provider: 'codex', accountId }
      : { action: 'login', provider, accountId, ...(method === 'token' ? { method } : {}) });
  };
  const makeDefault = (id: string) => view ? send({ action: 'route', revision: view.revision, routing: {
    ...view.routing, defaults: { ...view.routing.defaults, [provider]: id },
  } }) : Promise.resolve(null);
  const addAccount = async (label: string, directory?: string, launch?: SignInMethod) => {
    if (!view) return;
    const previous = new Set(accounts.map(account => account.id));
    const added = await send({ action: 'add', provider, label, ...(directory ? { directory } : {}) });
    const account = added?.accounts.filter(item => item.provider === provider && item.label === label && !previous.has(item.id)).at(-1);
    if (!account) return;
    setDialog(null);
    if (directory) await send({ action: 'check', provider, accountId: account.id });
    else if (launch) await startLogin(account.id, launch);
  };
  const shown = active ? [active, ...accounts.filter(account => account.id !== active.id)] : accounts;
  const nextName = `${providerNames[provider]} account ${accounts.length + 1}`;
  const profiles = view?.profiles?.filter(profile => profile.provider === provider) ?? [];
  const dialogAccount = dialog?.kind === 'account' ? accounts.find(account => account.id === dialog.id) : undefined;
  const hasSignedIn = accounts.some(account => account.status === 'signed-in');
  return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    <div className="provider-accounts-header">
      <div className="provider-account-tabs" role="group" aria-label="AI provider">
        {(Object.keys(providerTitles) as Provider[]).map(item => <button key={item} type="button" disabled={busy && !!view} aria-pressed={provider === item} onClick={() => {
          if (provider === item) return;
          setProvider(item); openError(null);
        }}>{providerTitles[item]}</button>)}
      </div>
    </div>
    {relayBlocked && <p role="status" className="settings-message">Account changes require a relay update.</p>}
    {dialog?.kind !== 'account' && error && <p role="alert" className="settings-error">{error}</p>}
    {dialog?.kind !== 'account' && busy && activity && <ActivityLine text={activity} />}
    {notice && <p role="status" className="provider-account-notice">{notice}</p>}
    {!connected && <p role="status" className="settings-message">{connectionPending ? 'Checking connection…' : connectionMessage || 'Connect to your computer to see your accounts.'}</p>}
    {connected && !view && !error && !relayBlocked && <p role="status" className="settings-message">Loading accounts…</p>}
    {!view && connected && (error || relayBlocked) && <button className="quiet-button" disabled={busy} onClick={() => void load()}>Retry</button>}
    {view && <section className="provider-account-group" aria-label={`${providerTitles[provider]} accounts`}>
      <div className="provider-account-group-heading">
        <div><h3>{providerNames[provider]} accounts</h3><span className="provider-account-sub">{computerName}</span></div>
        <div className="provider-account-actions">
          {refreshing ? <span className="provider-account-sub" role="status">Checking sign-ins…</span>
            : checkedAt !== null && <span className="provider-account-sub provider-account-checked">Checked {timeAgo(checkedAt, now)}</span>}
          <button className="quiet-button provider-refresh" type="button" aria-label="Refresh accounts" disabled={!connected || busy || refreshing}
            onClick={() => void refreshSignIns(true)}><RefreshCw size={14} aria-hidden="true" />Refresh</button>
          {hasSignedIn && <button className="quiet-button provider-add-trigger" type="button" disabled={disabled || dialog?.kind === 'add'}
            onClick={() => openError({ kind: 'add' })}><Plus size={14} aria-hidden="true" />Sign in to another account</button>}
        </div>
      </div>
      <ul aria-busy={refreshing}>{shown.map(account => {
        const login = logins.find(item => item.accountId === account.id);
        const guided = login && login.id !== dismissedLogin && (login.state === 'waiting' || login.state === 'failed' || login.state === 'expired');
        const state = signInState(account, signingIn(account.id), now);
        const isDefault = account.id === active?.id;
        const label = accountLabel(account);
        const method = !claude && deviceMethods[account.id] ? 'device' : preferredMethod;
        const showPrimary = !guided && state.tone !== 'ok' && state.tone !== 'warn';
        return <li key={account.id} className="provider-inline-account">
          <div className="provider-inline-identity">
            <div className="provider-account-copy">
              <div className="provider-account-id"><strong>{label}</strong>{isDefault && <span className="provider-account-default">Default</span>}</div>
              <div className="provider-account-details">
                <span>{accountSource(account, computerName)}</span>
                {account.identity && <span>{maskEmails(account.identity)}</span>}
                {account.status === 'signed-in' && account.plan && <span>{account.plan}</span>}
              </div>
            </div>
            <span className="provider-account-status" data-status={statusAttr(state)} role="status">{state.title}</span>
            <Popover className="provider-account-more" label={`More options for ${label}`} trigger={<MoreHorizontal size={18} aria-hidden="true" />}>
              {close => <div className="provider-account-more-options">
                {claude && !showPrimary && <button type="button" disabled={disabled || signingIn(account.id)}
                  onClick={() => { close(); void startLogin(account.id, 'signin'); }}>Run claude auth login --claudeai</button>}
                {claude && tokenSupported && !tokenBlocked && <button type="button" disabled={disabled || signingIn(account.id)}
                  onClick={() => { close(); void startLogin(account.id, 'token'); }}>Run claude setup-token</button>}
                {claude && tokenSupported && !tokenBlocked && <button type="button" disabled={disabled || signingIn(account.id)}
                  onClick={() => { close(); openError({ kind: 'paste', id: account.id }); }}>Paste a token</button>}
                {!isDefault && <button type="button" disabled={disabled} onClick={() => { close(); void makeDefault(account.id); }}>Make default</button>}
                <button type="button" onClick={() => { close(); openError({ kind: 'account', id: account.id }); }}>Manage account</button>
                {isDefault && <button type="button" disabled={disabled} onClick={() => { close(); openError({ kind: 'link' }); }}>Link an existing profile</button>}
              </div>}
            </Popover>
          </div>
          {state.detail && state.tone !== 'ok' && <p className="provider-account-sub">{state.detail}</p>}
          {showPrimary && <div className="provider-login-controls">
            {!claude && <div className="provider-login-methods" role="group" aria-label={`Sign-in method for ${label}`}>
              {(['CLI', 'ChatGPT device code'] as const).map((label, index) => <button key={label} type="button" disabled={disabled}
                aria-pressed={(method === 'device') === Boolean(index)} onClick={() => setDeviceMethods(current => ({ ...current, [account.id]: Boolean(index) }))}>{label}</button>)}
            </div>}
            <button className="run-command-button" type="button" disabled={disabled || (method === 'cli' && !!cliBlocked)}
              onClick={() => void (method === 'device' && account.id === 'current' ? addAccount(nextName, undefined, 'device') : startLogin(account.id, method))}>
              <Play size={13} aria-hidden="true" /><span>{method === 'device' ? 'Sign in with ChatGPT' : <>Run <code>{signInCommand[method]}</code></>}</span></button>
            {method === 'cli' && cliBlocked && <p className="provider-account-sub">{cliBlocked}</p>}
            {method === 'device' && account.id === 'current' && <p className="provider-account-sub">Device sign-in uses a separate profile.</p>}
          </div>}
          {!isDefault && state.tone === 'ok' && active?.status !== 'signed-in' &&
            <button className="quiet-button" type="button" disabled={disabled} onClick={() => void makeDefault(account.id)}>Use as default</button>}
          {guided && <ProviderSignIn key={login.id} login={login} profile={label} computerName={computerName}
            method={lastMethod.current[`${provider}:${account.id}`]} disabled={disabled}
            onInput={async data => !!await send({ action: 'input', loginId: login.id, data })}
            onCancel={() => void send({ action: 'cancel', loginId: login.id })}
            onAlternate={claude ? undefined : () => setDismissedLogin(login.id)}
            onRetry={() => void startLogin(account.id, loginMethod(login, lastMethod.current[`${provider}:${account.id}`]))} />}
          {dialog?.kind === 'paste' && dialog.id === account.id && <PasteProviderToken disabled={disabled}
            onCancel={() => setDialog(null)} onSubmit={async (token, createdAt) => {
              if (await send({ action: 'saveToken', accountId: account.id, token, createdAt })) setDialog(null);
            }} />}
        </li>;
      })}</ul>
      {(dialog?.kind === 'add' || dialog?.kind === 'link') &&
        <AddProviderProfile key={dialog.kind} computerName={computerName} suggestedName={nextName} profiles={profiles}
          disabled={disabled} linking={dialog.kind === 'link'} onSubmit={addAccount} onCancel={() => setDialog(null)} />}
      {dialogAccount && <AccountDialog key={dialogAccount.id} account={dialogAccount} view={view} isDefault={dialogAccount.id === active?.id}
        multiple={accounts.length > 1} computerName={computerName} disabled={disabled} busy={busy} activity={activity}
        now={now} signingIn={signingIn(dialogAccount.id)} error={error} send={send} makeDefault={() => makeDefault(dialogAccount.id)}
        onError={setError} onClose={() => setDialog(null)} />}
    </section>}
  </section>;
}
