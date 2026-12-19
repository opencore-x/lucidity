import { useCallback, useEffect, useRef, useState } from 'react';
import { ChevronRight, MoreHorizontal, Play, Plus } from 'lucide-react';
import { relayHandlesTokens, relayKeepsProviderAction, type ProviderAccount, type ProviderAccountCommand, type ProviderHealth, type RelayCapabilities } from '@lucidity/shared';
import { api, errorText } from './api';
import { ProviderSignIn, loginMethod, signInCommand, type SignInMethod } from './ProviderSignIn';
import { AddProviderProfile, PasteProviderToken } from './ProviderAccountForms';
import { ProviderAccountDetails } from './ProviderAccountDetails';
import type { AccountView, SendAccountCommand } from './ProviderAccountRouting';
import './provider-accounts.css';
import { Popover } from './Popover';
import { ActivityLine, accountLabel, activityText, hasToken, hasUsableSignIn, maskEmails, providerNames, providerTitles, relayTokenMessage, signInState, statusAttr, type Provider } from './providerAccountParts';

type Draft = { name: string; id?: string };

export function ProviderAccountsSettings({ active: pageActive, computerId, computerName, connected, writable, connectionPending, connectionMessage, health, relay }: {
  active: boolean; computerId?: string; computerName: string; connected: boolean; writable: boolean; connectionPending: boolean;
  connectionMessage?: string; health?: Record<Provider, ProviderHealth>; relay?: RelayCapabilities;
}) {
  const [view, setView] = useState<AccountView | null>(null);
  const [error, setError] = useState('');
  const [pendingCommand, setPendingCommand] = useState<{ activity?: string; progressInButton?: boolean } | null>(null);
  const [relayBlocked, setRelayBlocked] = useState(false);
  const [provider, setProvider] = useState<Provider>('claude');
  const [dialog, setDialog] = useState<{ kind: 'link' } | { kind: 'account' | 'paste'; id: string } | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [notice, setNotice] = useState('');
  const [tokenRelayStale, setTokenRelayStale] = useState(false);
  const [drafts, setDrafts] = useState<Partial<Record<Provider, Draft>>>({});
  const [methods, setMethods] = useState<Record<string, SignInMethod>>({});
  const draft = drafts[provider];
  const [now, setNow] = useState(Date.now());
  const alive = useRef(true), working = useRef(false);
  const inspecting = useRef(false), requestVersion = useRef(0);
  const lastMethod = useRef<Record<string, SignInMethod>>({});
  const busy = pendingCommand !== null;
  const savingAssignment = pendingCommand?.progressInButton === true;
  const activity = savingAssignment ? '' : pendingCommand?.activity ?? '';
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);
  useEffect(() => { const timer = setInterval(() => setNow(Date.now()), 15_000); return () => clearInterval(timer); }, []);
  useEffect(() => { if (!notice) return; const timer = setTimeout(() => setNotice(''), 7000); return () => clearTimeout(timer); }, [notice]);
  const send = useCallback<SendAccountCommand>(async (command, { assignmentReview, progressInButton } = {}) => {
    if (working.current || !connected || !computerId) return null;
    requestVersion.current++;
    working.current = true; setPendingCommand({ activity: activityText(command), progressInButton });
    try {
      const result = await api.request('providerAccounts', { computerId, command: command as ProviderAccountCommand });
      if (!alive.current) return null;
      setView(result); setError('');
      if (command.action === 'saveToken') setNotice('Token saved. This account now signs in with it.');
      else if (command.action === 'clearToken') setNotice('Token removed.');
      return result;
    } catch (cause) {
      const message = errorText(cause);
      const routing = command.action === 'route' || command.action === 'routeExclusive';
      if ((command.action === 'check' || routing) && alive.current) {
        const latest = await api.request('providerAccounts', { computerId, command: { action: 'list' } }).catch(() => null);
        if (latest && alive.current) {
          setView(latest);
          if (assignmentReview && routing && latest.revision !== command.revision &&
            message === 'Accounts changed on another device. Reload before saving.') {
            setError('');
            return null;
          }
        }
      }
      if (alive.current) {
        if (message === 'This action is not supported by the connected relay.') {
          // The relay is older than this app. A token command it does not know leaves everything else working.
          if (command.action === 'saveToken') { setTokenRelayStale(true); setError(relayTokenMessage); }
          else if (command.action === 'loginCli') setError('Update the relay to run Codex CLI sign-in.');
          else if (command.action === 'routeExclusive') setError('Update the relay to change exclusive assignments.');
          else { setRelayBlocked(true); setDialog(null); }
        } else setError(message);
      }
      return null;
    } finally { working.current = false; if (alive.current) setPendingCommand(null); }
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
  const profiles = view?.profiles?.filter(profile => profile.provider === provider) ?? [];
  const exclusiveReady = view?.exclusiveSupported === true && relayKeepsProviderAction(relay, 'routeExclusive') === true;
  async function createProfile(label: string, directory?: string) {
    const previous = new Set(accounts.map(account => account.id));
    const added = await send({ action: 'add', provider, label, ...(directory ? { directory } : {}) });
    return added?.accounts.find(item => item.provider === provider && item.label === label && !previous.has(item.id));
  }
  const beginDraft = (method: SignInMethod = preferredMethod) => {
    setDrafts(old => ({ ...old, [provider]: { name: '' } }));
    setMethods(old => ({ ...old, [provider + ':draft']: method }));
    openError(null);
  };
  const startLogin = async (accountId: string, method: SignInMethod = preferredMethod) => {
    if (method === 'cli' && (claude || cliBlocked)) return;
    if (method === 'device' && accountId === 'current') {
      beginDraft(method);
      return;
    }
    setMethods(old => ({ ...old, [`${provider}:${accountId}`]: method }));
    if (accountId === 'draft') {
      if (!draft?.name.trim()) return;
      const account = draft.id ? { id: draft.id } : await createProfile(draft.name.trim());
      if (!account) return;
      accountId = account.id;
      setDrafts(old => ({ ...old, [provider]: { ...draft, id: accountId } }));
    }
    lastMethod.current[`${provider}:${accountId}`] = method;
    setDialog(null);
    await send(method === 'cli' ? { action: 'loginCli', provider: 'codex', accountId }
      : { action: 'login', provider, accountId, ...(method === 'token' ? { method } : {}) });
  };
  const linkAccount = async (label: string, directory: string) => {
    const account = await createProfile(label, directory);
    if (account) {
      await send({ action: 'check', provider, accountId: account.id });
      setDialog(null);
    }
  };
  const dismissDraft = async () => {
    if (draft?.id) {
      const login = logins.find(item => item.accountId === draft.id && item.state === 'waiting');
      const latest = await send(login ? { action: 'cancel', loginId: login.id } : { action: 'list' });
      if (!latest) return;
      const account = latest.accounts.find(item => item.provider === provider && item.id === draft.id);
      if (account && account.status !== 'signed-in' && !account.identity &&
        !await send({ action: 'remove', provider, accountId: draft.id })) return;
    }
    setDrafts(old => ({ ...old, [provider]: undefined }));
    setMethods(old => ({ ...old, [provider + ':draft']: preferredMethod }));
  };
  const draftComplete = !!draft?.id && accounts.some(account => account.id === draft.id && account.status === 'signed-in');
  useEffect(() => {
    if (!draftComplete) return;
    setDrafts(old => ({ ...old, [provider]: undefined }));
    setMethods(old => ({ ...old, [provider + ':draft']: preferredMethod }));
  }, [draftComplete, provider, preferredMethod]);
  const hasAssignment = (account: ProviderAccount) => view?.routing.rules.some(rule =>
    rule.provider === account.provider && rule.accountId === account.id);
  const configured = accounts.filter(account => account.source === 'current' || !!account.identity || account.status === 'signed-in' ||
    active?.id === account.id || hasAssignment(account));
  const shown = active ? [active, ...configured.filter(account => account.id !== active.id)] : configured;
  const firstUse = shown.length === 1 && shown[0].source === 'current' && !shown[0].identity && !hasToken(shown[0]) &&
    shown[0].status !== 'signed-in' && !hasAssignment(shown[0])
    ? shown[0] : undefined;
  const pending = draft && !draftComplete ? draft.id ?
    accounts.find(account => account.id === draft.id) : { provider, id: 'draft', label: draft.name, source: 'managed' as const, status: 'sign-in-needed' as const } : undefined;
  const unverified = accounts.filter(account => !configured.includes(account) && account.id !== pending?.id);
  const nextName = shown.length === 1 && accountLabel(shown[0]) !== 'Work' ? 'Work' : `${providerNames[provider]} account ${accounts.length + 1}`;
  const dialogAccount = dialog?.kind === 'account' ? accounts.find(account => account.id === dialog.id) : undefined;
  const hasSignedIn = accounts.some(account => account.status === 'signed-in' || !!account.identity);
  const usableCount = shown.filter(account => hasUsableSignIn(account, now)).length;
  const savedHeading = usableCount > 0 && usableCount < shown.length ? 'Accounts'
    : usableCount ? shown.length === 1 ? 'Connected account' : 'Connected accounts'
      : shown.length === 1 ? 'Saved account' : 'Saved accounts';
  const renderAccount = (account: ProviderAccount, temporary = false, entry = false) => {
    const login = logins.find(item => item.accountId === account.id);
    const guided = login?.state === 'waiting';
    const failed = login?.state === 'failed' || login?.state === 'expired';
    const recovered = failed && hasUsableSignIn(account, now);
    const state = signInState(account, signingIn(account.id), now);
    const signedOut = (failed && !recovered) || (temporary && !guided);
    const assignedWorkPaused = !temporary && !guided && account.status === 'sign-in-needed' && hasAssignment(account);
    const isDefault = account.id === active?.id;
    const label = accountLabel(account);
    const methodKey = `${provider}:${temporary ? 'draft' : account.id}`;
    const method = methods[methodKey] ?? (login ? loginMethod(login, lastMethod.current[`${provider}:${account.id}`]) : preferredMethod);
    const editingDraft = temporary && !draft?.id;
    const showPrimary = !guided && (!entry || !draft) && (temporary || failed || (state.tone !== 'ok' && state.tone !== 'warn'));
    const status = signedOut && state.tone !== 'needed' ? 'Signed out' : state.title;
    const commandLabel = method === 'device' ? 'Get device code' : `Run ${signInCommand[method]}`;
    const timedOut = login?.state === 'expired';
    const avatar = <span className="provider-account-avatar" aria-hidden="true">{Array.from(label.trim())[0]?.toLocaleUpperCase() || 'A'}</span>;
    const statusBadge = <span className="provider-account-status" data-status={signedOut ? 'sign-in-needed' : statusAttr(state)}
      role="status">{status}{assignedWorkPaused && ' · Assigned work paused'}</span>;
    const methodName = hasToken(account) ? 'Token' : account.source === 'existing' ? 'Linked profile'
      : login?.state === 'complete' && loginMethod(login) === 'device' ? 'ChatGPT device code'
      : account.source === 'current' || login?.state === 'complete' ? 'CLI' : undefined;
    const runDisabled = disabled || (method === 'cli' && !!cliBlocked) || (editingDraft && !draft?.name.trim());
    const loginControls = <div className="provider-login-controls">
      {(!claude || (tokenSupported && !tokenBlocked)) && <div className="provider-login-methods" role="group" aria-label={`Sign-in method for ${label || 'the new account'}`}>
        {([['CLI', preferredMethod], claude ? ['Token', 'token'] : ['ChatGPT device code', 'device']] as [string, SignInMethod][])
          .map(([name, value]) => <button key={value} type="button" disabled={disabled}
            aria-pressed={method === value} onClick={() => setMethods(old => ({ ...old, [methodKey]: value }))}>{name}</button>)}
      </div>}
      <button className="run-command-button" type="button" disabled={runDisabled}
        aria-label={assignedWorkPaused ? `${commandLabel} for ${label}` : undefined}
        onClick={() => void startLogin(temporary ? 'draft' : account.id, method)}>
        <Play size={13} aria-hidden="true" /><span>{method === 'device' ? 'Get device code' : <>Run <code>{signInCommand[method]}</code></>}</span></button>
      {temporary && <button className="quiet-button provider-draft-cancel" type="button" disabled={busy || (!!draft?.id && disabled)}
        onClick={() => void dismissDraft()}>Cancel</button>}
      {method === 'cli' && cliBlocked && <p className="provider-account-sub">{cliBlocked}</p>}
      {method === 'device' && account.id === 'current' && <p className="provider-account-sub">Device sign-in uses a separate profile.</p>}
    </div>;
    if (editingDraft && draft) return <li key={account.id} className="provider-inline-account provider-draft-name" data-draft>
      <form className="provider-inline-form provider-name-first" onSubmit={event => {
        event.preventDefault();
        if (!runDisabled) void startLogin('draft', method);
      }}>
        <label>Account name<input autoFocus required maxLength={60} value={draft.name} placeholder={nextName} disabled={disabled}
          onChange={event => {
            const name = event.target.value;
            setDrafts(old => ({ ...old, [provider]: { name } }));
          }} /></label>
        <p className="provider-account-sub">The account appears in the list after sign-in succeeds.</p>
        {loginControls}
      </form>
    </li>;
    return <li key={account.id} className={`provider-inline-account${entry ? ' provider-first-use' : ''}`} data-draft={temporary || undefined}
      data-assigned-work-paused={assignedWorkPaused || undefined}>
      {!entry && <div className="provider-inline-identity">
        {temporary ? <>{avatar}<div className="provider-account-copy"><strong>{label}</strong>
          {failed && <span className="provider-account-status" data-status="sign-in-needed" role="status">
            Signed out{timedOut && ' · Sign-in timed out.'}
          </span>}</div></> :
          <button className="provider-account-open" aria-label={`Open ${label} details`}
            onClick={() => openError({ kind: 'account', id: account.id })}>
            {avatar}
            <span className="provider-account-copy">
              <span className="provider-account-id"><strong>{label}</strong>{isDefault && <span className="provider-account-default">Default</span>}</span>
              {assignedWorkPaused ? statusBadge : <span className="provider-account-details">
                {(account.identity || methodName) && <span>{[account.identity && maskEmails(account.identity), methodName].filter(Boolean).join(' · ')}</span>}
                {account.status === 'signed-in' && account.plan && <span>{account.plan}</span>}
              </span>}
            </span>
            {!assignedWorkPaused && statusBadge}
            <ChevronRight className="provider-account-chevron" size={14} aria-hidden="true" />
          </button>}
        {temporary && !failed && statusBadge}
        {!temporary && <Popover className="provider-account-more" label={`More options for ${label}`} trigger={<MoreHorizontal size={18} aria-hidden="true" />}>
          {close => <div className="provider-account-more-options">
            {claude && !showPrimary && <button type="button" disabled={disabled || signingIn(account.id)}
              onClick={() => { close(); void startLogin(account.id, 'signin'); }}>Run claude auth login --claudeai</button>}
            {claude && tokenSupported && !tokenBlocked && <button type="button" disabled={disabled || signingIn(account.id)}
              onClick={() => { close(); void startLogin(account.id, 'token'); }}>Run claude setup-token</button>}
            {claude && tokenSupported && !tokenBlocked && <button type="button" disabled={disabled || signingIn(account.id)}
              onClick={() => { close(); openError({ kind: 'paste', id: account.id }); }}>Paste a token</button>}
            <button type="button" onClick={() => { close(); openError({ kind: 'account', id: account.id }); }}>Manage account</button>
            {isDefault && <button type="button" disabled={disabled} onClick={() => { close(); openError({ kind: 'link' }); }}>Link an existing profile</button>}
          </div>}
        </Popover>}
      </div>}
      {entry && !guided && !failed && !draft && <p className="provider-entry-instruction">Run the {method === 'device' ? 'ChatGPT sign-in' : method === 'token' ? 'token setup' : 'CLI sign-in'} on {computerName}.</p>}
      {state.detail && state.tone !== 'ok' && <p className="provider-account-sub">{state.detail}</p>}
      {failed && (!temporary || !timedOut) && <p className="provider-account-sub" role="status">{timedOut ? 'Sign-in timed out.' : maskEmails(login.message)}
        {recovered && ' The existing sign-in is still active.'}</p>}
      {failed && !recovered && !temporary && account.identity && <p className="provider-account-sub">Sign in with the original account. Its assignments stay in place.</p>}
      {showPrimary && loginControls}
      {guided && <ProviderSignIn key={login.id} login={login} profile={label} computerName={computerName}
        method={lastMethod.current[`${provider}:${account.id}`]} disabled={disabled}
        onInput={async data => !!await send({ action: 'input', loginId: login.id, data })}
        onCancel={() => void (temporary ? dismissDraft() : send({ action: 'cancel', loginId: login.id }))} />}
      {dialog?.kind === 'paste' && dialog.id === account.id && <PasteProviderToken disabled={disabled}
        onCancel={() => setDialog(null)} onSubmit={async (token, createdAt) => {
          if (await send({ action: 'saveToken', accountId: account.id, token, createdAt })) setDialog(null);
        }} />}
    </li>;
  };
  const heading = <header className="provider-page-heading"><h2 id={pageActive ? 'settings-heading' : undefined} tabIndex={-1}>AI accounts</h2>
    <span className="provider-computer-status" data-connected={connected} role="status">
      {computerName} · {connectionPending ? 'Checking connection' : !connected ? 'Offline' : writable ? 'Connected' : 'Viewing'}
    </span>
  </header>;
  if (view && dialogAccount) return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    {heading}
    {notice && <p role="status" className="provider-account-notice">{notice}</p>}
    <ProviderAccountDetails key={dialogAccount.id} account={dialogAccount} view={view} computerName={computerName}
      blocked={!connected || !writable || relayBlocked} tokensAvailable={tokenSupported && !tokenBlocked}
      busy={busy} activity={activity} savingAssignment={savingAssignment} now={now} signingIn={signingIn(dialogAccount.id)} error={error} exclusiveReady={exclusiveReady}
      send={send} onError={setError} onBack={() => openError(null)} onLogin={method => void startLogin(dialogAccount.id, method)} />
  </section>;
  return <section className="settings-section provider-account-settings" aria-label="Provider accounts">
    {heading}
    <div className="provider-accounts-header">
      <div className="provider-account-tabs" role="group" aria-label="AI provider">
        {(Object.keys(providerTitles) as Provider[]).map(item => <button key={item} type="button" disabled={busy && !!view} aria-pressed={provider === item} onClick={() => {
          if (provider === item) return;
          setProvider(item); openError(null);
        }}>{providerTitles[item]}</button>)}
      </div>
    </div>
    {relayBlocked && <p role="status" className="settings-message">Account changes require a relay update.</p>}
    {error && <p role="alert" className="settings-error">{error}</p>}
    {busy && activity && <ActivityLine text={activity} />}
    {notice && <p role="status" className="provider-account-notice">{notice}</p>}
    {!connected && <p role="status" className="settings-message">{connectionPending ? 'Checking connection…' : connectionMessage || 'Connect to your computer to see your accounts.'}</p>}
    {connected && !view && !error && !relayBlocked && <p role="status" className="settings-message">Loading accounts…</p>}
    {!view && connected && (error || relayBlocked) && <button className="quiet-button" disabled={busy} onClick={() => void load()}>Retry</button>}
    {view && <section className="provider-account-group" aria-label={`${providerTitles[provider]} accounts`}>
      <div className="provider-account-group-heading">
        <h3>{firstUse ? `Sign in to ${providerTitles[provider]}` : savedHeading}</h3>
        <button className="quiet-button provider-refresh" type="button" aria-label="Refresh accounts" disabled={!connected || busy || refreshing}
          onClick={() => void refreshSignIns(true)}>{refreshing ? 'Refreshing…' : 'Refresh'}</button>
      </div>
      <ul className={firstUse ? 'provider-entry-list' : 'provider-saved-accounts'} aria-busy={refreshing}>
        {firstUse ? renderAccount(firstUse, false, true) : shown.map(account => renderAccount(account))}
      </ul>
      {firstUse && !signingIn(firstUse.id) && !draft && <div className="provider-account-actions provider-root-actions">
        <button className="quiet-button" type="button" disabled={disabled || dialog?.kind === 'link'}
          onClick={() => openError({ kind: 'link' })}>Link existing profile</button>
        {claude && tokenSupported && !tokenBlocked && <button className="quiet-button" type="button" disabled={disabled}
          onClick={() => openError({ kind: 'paste', id: firstUse.id })}>Paste a token</button>}
      </div>}
      {hasSignedIn && !pending && dialog?.kind !== 'link' && <div className="provider-root-actions">
        <button className="quiet-button provider-add-trigger" type="button" disabled={disabled}
          onClick={() => beginDraft()}><Plus size={14} aria-hidden="true" />Add another account</button>
      </div>}
      {pending && <section className="provider-pending-signin" aria-label="New account sign-in" data-retry={
        pending.id !== 'draft' && !signingIn(pending.id) || undefined}>
        <h3>{pending.id !== 'draft' && !signingIn(pending.id) ? 'Sign-in attempt' : 'Add another account'}</h3>
        <ul>{renderAccount(pending, true)}</ul>
      </section>}
      {unverified.length > 0 && <details className="provider-unverified">
        <summary>Unverified profiles ({unverified.length})</summary><ul>{unverified.map(account => renderAccount(account))}</ul>
      </details>}
      {dialog?.kind === 'link' &&
        <AddProviderProfile key={dialog.kind} computerName={computerName} suggestedName={nextName} profiles={profiles}
          disabled={disabled} onSubmit={linkAccount} onCancel={() => setDialog(null)} />}
    </section>}
  </section>;
}
