import { useState } from 'react';
import { Loader2, Play } from 'lucide-react';
import { assignProviderAccount, type ProviderAccount, type ProviderAccountCommand, type ProviderAccountsView } from '@lucidity/shared';
import { errorText } from './api';
import { Modal } from './ui';
import { AccountIdentity, ActivityLine, InfoTip, accountLabel, accountSource, browserTip, formatDate, hasToken as holdsToken, isTokenIdentity, oneYearTip, providerNames, relayTokenMessage, signInState, statusAttr, tokenStorageNote } from './providerAccountParts';

type Send = (command: ProviderAccountCommand) => Promise<ProviderAccountsView | null>;

export function AccountDialog({ account, view, isDefault, computerName, disabled, busy, activity, tokenPasteBlocked, now, signingIn, error, send, makeDefault, startLogin, onError, onClose }: {
  account: ProviderAccount; view: ProviderAccountsView; isDefault: boolean; computerName: string; disabled: boolean; busy: boolean; activity: string; tokenPasteBlocked: boolean; now: number; signingIn: boolean; error: string;
  send: Send; makeDefault: () => Promise<unknown>; startLogin: (method: 'signin' | 'token') => void; onError: (message: string) => void; onClose: () => void;
}) {
  const { provider, id: accountId } = account;
  const claude = provider === 'claude', current = account.source === 'current';
  const state = signInState(account, signingIn, now);
  const hasToken = holdsToken(account);
  const storage = tokenStorageNote(account, computerName);
  const [pasting, setPasting] = useState(false), [token, setToken] = useState(''), [created, setCreated] = useState('');
  const today = new Date().toISOString().slice(0, 10);
  const label = accountLabel(account);
  const [name, setName] = useState(label);
  const [scope, setScope] = useState<'organization' | 'repository'>('organization'), [target, setTarget] = useState('');
  const rules = view.routing.rules.filter(rule => rule.provider === provider && rule.accountId === accountId);
  return <Modal title={label} onClose={onClose} className="account-dialog"
    footer={<>
      {!current && <button className="quiet-button danger-text" disabled={disabled || signingIn} onClick={() => {
        if (window.confirm('Disconnect this account? Its credentials and conversations stay on the computer.')) void send({ action: 'remove', provider, accountId }).then(done => { if (done) onClose(); });
      }}>Disconnect</button>}
      <button className="primary-button" onClick={onClose}>Done</button>
    </>}>
    <div className="account-dialog-summary">
      <span className="provider-account-status" data-status={statusAttr(state)} role="status">{state.title}</span>
      <span>{accountSource(account, computerName)}</span>
      {account.identity && !isTokenIdentity(account) && <AccountIdentity key={account.identity} identity={account.identity} />}
      {isTokenIdentity(account) && <span>Claude does not share the account email for tokens</span>}
      {account.status === 'signed-in' && account.plan && <span>{account.plan}</span>}
    </div>
    {error && <p role="alert" className="settings-error">{error}</p>}
    {busy && activity && <ActivityLine text={activity} />}
    {state.tone === 'warn' && <p className="provider-account-notice" data-tone="warn">{state.detail}. Create a new token before then so Claude does not stop.</p>}

    <section className="account-dialog-section">
      <h3>Sign-in</h3>
      {claude && hasToken && <p>{account.tokenExpiresAt !== undefined
        ? `A one-year token works until ${formatDate(account.tokenExpiresAt)}.`
        : account.tokenSavedAt ? `Saved ${formatDate(account.tokenSavedAt)}. Claude does not report when a token expires, so add the date you created it to see one.`
        : 'This account uses a token. Claude does not report when it expires.'}{storage && ` ${storage}`}</p>}
      {claude && view.tokenSupported && !hasToken && <p>Claude sign-ins expire every few weeks. A one-year token keeps this account signed in.</p>}
      <div className="account-dialog-options" data-numbered={!hasToken}>
        {claude && view.tokenSupported && !hasToken && <div className="account-dialog-option">
          <button className="run-command-button" data-recommended="true" disabled={disabled || signingIn} onClick={() => startLogin('token')}>
            <Play size={13} aria-hidden="true" />Run <code>claude setup-token</code>
          </button>
          <InfoTip label="About one-year tokens (recommended)">Recommended. {oneYearTip}</InfoTip>
        </div>}
        {(!current || claude) && <div className="account-dialog-option">
          <button className="run-command-button" disabled={disabled || signingIn} onClick={() => startLogin('signin')}>
            {account.status === 'signed-in' ? 'Sign in again with your browser' : claude ? 'Sign in with your browser' : 'Sign in with ChatGPT'}
          </button>
          {claude && <InfoTip label="About browser sign-ins">{browserTip}</InfoTip>}
        </div>}
        {claude && view.tokenSupported && <div className="account-dialog-option"><button className="run-command-button" disabled={disabled || signingIn || tokenPasteBlocked} aria-expanded={pasting} onClick={() => setPasting(value => !value)}>
          {hasToken ? 'Replace with another token' : 'I already have a token'}
        </button></div>}
      </div>
      {tokenPasteBlocked && claude && <p className="provider-account-notice" data-tone="warn">{relayTokenMessage}</p>}
      {pasting && !tokenPasteBlocked && <form className="account-dialog-inline" onSubmit={async event => {
        event.preventDefault();
        const date = created ? new Date(`${created}T12:00:00`).getTime() : undefined;
        if (await send({ action: 'saveToken', accountId, token, ...(date ? { createdAt: date } : {}) })) { setToken(''); setCreated(''); setPasting(false); onClose(); }
      }}>
        <label>Token<input type="password" autoComplete="off" spellCheck={false} autoFocus value={token} onChange={event => setToken(event.target.value)} placeholder="sk-ant-…" required disabled={busy} /></label>
        <label>Created on <small>(optional)</small><input type="date" value={created} max={today} min={new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)} onChange={event => setCreated(event.target.value)} disabled={busy} /></label>
        <button className="primary-button" type="submit" disabled={disabled || token.trim().length < 20}>{busy ? <><Loader2 size={14} className="spin" aria-hidden="true" />Checking…</> : 'Check and save'}</button>
      </form>}
      {(!current || (claude && hasToken)) && <div className="account-dialog-actions">
        {!current && <button className="run-command-button" disabled={disabled || signingIn} onClick={() => void send({ action: 'check', provider, accountId })}>Check sign-in</button>}
        {claude && hasToken && <button className="run-command-button" data-danger="true" disabled={disabled || signingIn} onClick={() => void send({ action: 'clearToken', accountId })}>Remove token</button>}
      </div>}
      {current && !claude && <p>This is the Codex login already on {computerName}. Add another account to sign in to a different one.</p>}
    </section>

    <section className="account-dialog-section">
      <h3>Used for</h3>
      <p>{isDefault ? `The default ${providerNames[provider]} account. It runs any repository that has no assignment.` : 'Repositories without an assignment use the default account.'}</p>
      {!isDefault && <div className="account-dialog-actions"><button className="quiet-button" disabled={disabled} onClick={() => void makeDefault()}>Make default</button></div>}
      {rules.map(rule => <div className="account-dialog-rule" key={`${rule.scope}:${rule.target}`}>
        <span><strong>{rule.target}</strong><small>{rule.scope === 'organization' ? 'Every repository in this organization' : 'One repository'}</small></span>
        <button className="quiet-button" disabled={disabled} onClick={() => void send({ action: 'route', revision: view.revision, routing: { ...view.routing, rules: view.routing.rules.filter(item => item !== rule) } })}>Remove</button>
      </div>)}
      <form className="account-dialog-inline" onSubmit={async event => {
        event.preventDefault();
        try { if (await send(assignProviderAccount(view, { scope, target, provider, accountId }))) setTarget(''); }
        catch (cause) { onError(errorText(cause)); }
      }}>
        <label>Apply to<select value={scope} onChange={event => setScope(event.target.value as typeof scope)} disabled={disabled}>
          <option value="organization">An organization</option><option value="repository">One repository</option></select></label>
        <label>{scope === 'organization' ? 'Git host and organization' : 'Repository'}
          <input value={target} onChange={event => setTarget(event.target.value)} placeholder={scope === 'organization' ? 'github.com/acme' : 'github.com/acme/app'} required disabled={disabled} /></label>
        <button className="quiet-button" type="submit" disabled={disabled}>Assign</button>
      </form>
      {rules.length > 0 && <p>A repository assignment overrides its organization’s. Work pauses if the assigned account is unavailable.</p>}
    </section>

    <section className="account-dialog-section">
      <h3>Name</h3>
      <form className="account-dialog-inline" onSubmit={async event => {
        event.preventDefault();
        if (name.trim() && name.trim() !== label) await send({ action: 'rename', provider, accountId, label: name });
      }}>
        <label>Account name<input value={name} onChange={event => setName(event.target.value)} maxLength={60} required disabled={disabled} /></label>
        <button className="quiet-button" type="submit" disabled={disabled || !name.trim() || name.trim() === label}>Save name</button>
      </form>
    </section>
  </Modal>;
}
