import { useState } from 'react';
import { ChevronDown, ChevronLeft } from 'lucide-react';
import type { ProviderAccount } from '@lucidity/shared';
import { Popover } from './Popover';
import { PasteProviderToken } from './ProviderAccountForms';
import { ProviderAccountAssignments, type AssignmentDepth } from './ProviderAccountAssignments';
import type { AccountView, SendAccountCommand } from './ProviderAccountRouting';
import { ActivityLine, accountLabel, accountSource, hasToken, isTokenIdentity, isVerifiedUsableAccount, maskEmails, providerTitles, signInState, statusAttr, tokenStorageNote } from './providerAccountParts';
import type { SignInMethod } from './ProviderSignIn';

export function AccountBack({ children, onClick }: { children: string; onClick: () => void }) {
  return <button type="button" autoFocus className="provider-account-back" aria-label={`Back to ${children}`}
    onClick={onClick}><ChevronLeft size={15} aria-hidden="true" />{children}</button>;
}

export function ProviderAccountDetails({ account, view, computerName, blocked, busy, activity, savingAssignment, signingIn, now, error, exclusiveReady, tokensAvailable, send, onError, onBack, onLogin }: {
  account: ProviderAccount; view: AccountView; computerName: string; blocked: boolean; busy: boolean; activity: string;
  savingAssignment: boolean; signingIn: boolean; now: number; error: string; exclusiveReady: boolean; tokensAvailable: boolean; send: SendAccountCommand;
  onError: (message: string) => void; onBack: () => void; onLogin: (method: SignInMethod) => void;
}) {
  const [page, setPage] = useState<'details' | 'rename' | 'default' | 'disconnect' | 'token' | 'paste' | 'removeToken'>('details');
  const [name, setName] = useState(accountLabel(account));
  const [assignmentDepth, setAssignmentDepth] = useState<AssignmentDepth>();
  const assigning = !!assignmentDepth;
  const { provider, id: accountId } = account;
  const label = accountLabel(account);
  const disabled = blocked || busy || signingIn;
  const state = signInState(account, signingIn, now);
  const canAdd = !!account.identity || account.status === 'signed-in';
  const isDefault = view.routing.defaults[provider] === accountId;
  const assignments = view.routing.rules.filter(rule => rule.provider === provider && rule.accountId === accountId);
  const exclusive = assignments.some(rule => rule.exclusive);
  const canMakeDefault = !disabled && !isDefault && !exclusive && isVerifiedUsableAccount(account, now);
  const hasManagedToken = hasToken(account);
  const change = (next: typeof page) => { setPage(next); onError(''); };
  const summary = <div className="provider-detail-identity">
    <div><strong>{label}</strong><p className="provider-account-sub">{account.source !== 'current' && <>{providerTitles[provider]} · </>}{accountSource(account, computerName)}
      {account.identity && !isTokenIdentity(account) && <> · {maskEmails(account.identity)}</>}
      {account.status === 'signed-in' && account.plan && <> · {account.plan}</>}</p></div>
    {isDefault && <span className="provider-account-default">Default</span>}
    <span className="provider-account-status" data-status={statusAttr(state)} role="status">{state.title}</span>
    {assignmentDepth === 'exclusive' && <span className="provider-pending-badge">Pending</span>}
  </div>;
  const actions = page === 'details' && !assigning && <Popover label="Account actions" className="provider-account-more provider-detail-actions"
      trigger={<>Account actions<ChevronDown size={13} aria-hidden="true" /></>}>
      {close => <div className="provider-account-more-options">
        <button onClick={() => { close(); change('rename'); }}>Rename</button>
        {!isDefault && !exclusive && <button disabled={!canMakeDefault} onClick={() => { close(); change('default'); }}>Make default</button>}
        {provider === 'claude' && (tokensAvailable || hasManagedToken) && <button onClick={() => { close(); change('token'); }}>Manage token</button>}
        <button disabled={disabled} onClick={() => { close(); void send({ action: 'check', provider, accountId }); }}>Check sign-in</button>
        {accountId !== 'current' && <button onClick={() => { close(); change('disconnect'); }}>Disconnect</button>}
      </div>}
    </Popover>;
  const disconnectBlocked = isDefault || assignments.length > 0;
  const save = async (command: Parameters<SendAccountCommand>[0], complete: () => void) => {
    if (await send(command)) complete();
  };
  const tokenPage = page === 'paste' || page === 'removeToken';
  return <div className="provider-account-detail">
    {!assigning && <div className="provider-detail-nav">
      <AccountBack onClick={page === 'details' ? onBack : () => change(tokenPage ? 'token' : 'details')}>
        {page === 'details' ? 'AI accounts' : tokenPage ? 'Token management' : label + ' details'}
      </AccountBack>
      {actions}
    </div>}
    {summary}
    {error && <p role="alert" className="settings-error">{error}</p>}
    {busy && activity && <ActivityLine text={activity} />}
    {page === 'details' && <>
      {(assigning || canAdd || assignments.length > 0) && <ProviderAccountAssignments {...{ account, view, disabled, exclusiveReady, now, send, onError }}
        onDepth={setAssignmentDepth} canAdd={canAdd} saving={savingAssignment} />}
    </>}
    {page === 'rename' && <form className="provider-inline-form" onSubmit={event => {
      event.preventDefault();
      if (!disabled && name.trim() && name.trim() !== label) void save({ action: 'rename', provider, accountId, label: name.trim() }, () => change('details'));
    }}><label>Account name<input autoFocus value={name} onChange={event => setName(event.target.value)} maxLength={60} required disabled={disabled} /></label>
      <button className="primary-button" disabled={disabled || !name.trim() || name.trim() === label}>Save name</button></form>}
    {page === 'default' && <section className="provider-detail-section">
      <h3>Make {label} the {providerTitles[provider]} default?</h3>
      <p>New conversations in unassigned repositories use {label}. Existing assignments and pinned conversations keep their accounts.</p>
      {!isVerifiedUsableAccount(account, now) && <p role="status">Check this account’s sign-in before making it the default.</p>}
      <div className="provider-account-actions"><button className="quiet-button" onClick={() => change('details')}>Cancel</button>
        <button className="primary-button" disabled={!canMakeDefault} onClick={() => {
          if (!canMakeDefault) return;
          void save({ action: 'route', revision: view.revision, routing: {
            ...view.routing, defaults: { ...view.routing.defaults, [provider]: accountId },
          } }, () => change('details'));
        }}>Make default</button></div>
    </section>}
    {page === 'disconnect' && <section className="provider-detail-section">
      <div className="provider-confirmation-panel">
      <h3>Disconnect {label} from Lucidity?</h3>
      <p>Profile credentials and conversation history stay on {computerName}. Conversations pinned to {label} can’t continue in Lucidity after disconnecting.</p>
      {hasManagedToken && <p>Lucidity removes its saved token for this profile.</p>}
      {disconnectBlocked && <p role="status">Before disconnecting, {isDefault && assignments.length > 0 ? 'change the default account and clear these assignments' : isDefault ? 'make another account the default' : 'remove this account’s assignments'}.</p>}
      </div>
      <div className="provider-account-actions"><button className="quiet-button" onClick={() => change('details')}>{disconnectBlocked ? 'Back to account details' : 'Cancel'}</button>
        {!disconnectBlocked && <button className="run-command-button" data-danger="true" disabled={disabled} onClick={() => void save({ action: 'remove', provider, accountId }, onBack)}>Disconnect</button>}</div>
    </section>}
    {page === 'token' && <section className="provider-detail-section">
      <h3>Token management</h3>
      <p>{state.detail || (hasManagedToken ? 'A token is saved for this account.' : 'No saved token.')}</p>
      {tokenStorageNote(account, computerName) && <p>{tokenStorageNote(account, computerName)}</p>}
      {hasManagedToken && <>
        <span className="provider-field-caption">Saved token</span>
        <div aria-label="Saved token" className="provider-token-mask">••••••••••••••••</div>
      </>}
      {tokensAvailable && <div className="provider-detail-heading provider-token-action">
        <div><strong>{hasManagedToken ? 'Replace token' : 'Paste a token'}</strong><p>Lucidity checks the token before using it.</p></div>
        <button className="quiet-button" disabled={disabled} onClick={() => change('paste')}>{hasManagedToken ? 'Replace token' : 'Paste a token'}</button>
      </div>}
      {hasManagedToken && <div className="provider-detail-heading provider-token-action">
        <div><strong>Remove token</strong><p>Assignments remain if the account needs to sign in again.</p></div>
        <button className="quiet-button" disabled={disabled} onClick={() => change('removeToken')}>Remove token</button>
      </div>}
      {tokensAvailable && <div className="provider-account-actions">
        <button className="run-command-button" disabled={disabled} onClick={() => onLogin('token')}>Run <code>claude setup-token</code></button>
      </div>}
    </section>}
    {page === 'paste' && <PasteProviderToken disabled={disabled} onCancel={() => change('token')}
      onSubmit={(token, createdAt) => save({ action: 'saveToken', accountId, token, createdAt }, () => change('token'))} />}
    {page === 'removeToken' && <section className="provider-detail-section">
      <h3>Remove {label}’s token?</h3>
      <p>Lucidity removes this saved token. Assignments stay in place. Work pauses if this account needs to sign in again.</p>
      <div className="provider-account-actions"><button className="quiet-button" onClick={() => change('token')}>Cancel</button>
        <button className="run-command-button" data-danger="true" disabled={disabled} onClick={() => void save({ action: 'clearToken', accountId }, () => change('token'))}>Remove token</button></div>
    </section>}
  </div>;
}
