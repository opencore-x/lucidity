import { useState } from 'react';
import { ChevronLeft, Loader2, Lock, Plus } from 'lucide-react';
import { providerAccountTarget, type ProviderAccount } from '@lucidity/shared';
import { errorText } from './api';
import { accountLabel, isVerifiedUsableAccount, providerTitles } from './providerAccountParts';
import { assignmentLock, exclusivityConflicts, organizationOf, ruleKey, sameAccount, type AccountRule, type AccountView, type SendAccountCommand } from './ProviderAccountRouting';

export type AssignmentDepth = 'nested' | 'exclusive';
type Step = 'list' | 'add' | 'replace' | 'remove' | 'exclusiveReview' | 'exclusiveConfirm' | 'unlock';

export function ProviderAccountAssignments({ account, view, disabled, saving, exclusiveReady, canAdd, now, send, onError, onDepth }: {
  account: ProviderAccount; view: AccountView; disabled: boolean; saving: boolean; exclusiveReady: boolean; canAdd: boolean; now: number;
  send: SendAccountCommand; onError: (message: string) => void; onDepth: (depth?: AssignmentDepth) => void;
}) {
  const [step, setStep] = useState<Step>('list');
  const [scope, setScope] = useState<AccountRule['scope']>('organization');
  const [target, setTarget] = useState('');
  const [selected, select] = useState<AccountRule>();
  const [cleared, setCleared] = useState<string[]>([]);
  const [nextDefault, setNextDefault] = useState('');
  const [revision, setRevision] = useState(view.revision);
  const { rules, defaults } = view.routing;
  const { id: accountId, provider } = account;
  const assigned = rules.filter(rule => sameAccount(rule, provider, accountId));
  const heldLock = assigned.find(rule => rule.exclusive);
  const labelFor = (p: AccountRule['provider'], id: string) => {
    const row = view.accounts.find(item => item.provider === p && item.id === id);
    return row ? accountLabel(row) : 'Assigned account';
  };
  const display = (rule: AccountRule) => labelFor(rule.provider, rule.accountId) + ' · ' + providerTitles[rule.provider];
  const change = (next: Step) => { setStep(next); onDepth(next === 'list' ? undefined : next === 'exclusiveReview' || next === 'exclusiveConfirm' ? 'exclusive' : 'nested'); onError(''); };
  const begin = (next: Step, rule?: AccountRule) => {
    select(rule); setCleared([]); setNextDefault(''); setRevision(view.revision); change(next);
  };
  const stale = revision !== view.revision;
  const locked = disabled || stale;
  const publish = async (next: AccountRule[], exclusive = false, defaultAccount = defaults.codex) => {
    if (locked || (exclusive && !exclusiveReady)) return;
    const command = { revision, routing: { defaults: { ...defaults, codex: defaultAccount }, rules: next } };
    if (await send(exclusive ? { action: 'routeExclusive', ...command } : { action: 'route', ...command },
      { assignmentReview: true, progressInButton: step === 'add' })) {
      setTarget(''); change('list');
    }
  };
  const saveAssignment = async (rule: AccountRule) => {
    if (!canAdd || locked) return;
    if (assignmentLock(rules, rule)) { onError('An exclusive assignment protects this organization or account. Review the exclusive assignment before making changes.'); return; }
    const previous = rules.find(item => ruleKey(item) === ruleKey(rule));
    if (previous && previous.accountId !== rule.accountId && step !== 'replace') { select(rule); change('replace'); return; }
    await publish([...rules.filter(item => ruleKey(item) !== ruleKey(rule)), rule]);
  };
  const conflicts = selected ? exclusivityConflicts(rules, selected) : [];
  const lockedConflict = conflicts.some(rule => rule.exclusive);
  const wasDefault = provider === 'codex' && defaults.codex === accountId;
  const eligibleDefaults = view.accounts.filter(item => item.provider === 'codex' && item.id !== accountId &&
    isVerifiedUsableAccount(item, now) && !rules.some(rule => rule.exclusive && sameAccount(rule, 'codex', item.id)));
  const chosenDefault = eligibleDefaults.find(item => item.id === nextDefault);
  const remaining = conflicts.filter(rule => !cleared.includes(ruleKey(rule)));
  const canConfirm = exclusiveReady && isVerifiedUsableAccount(account, now) && !lockedConflict &&
    !remaining.length && (!wasDefault || !!chosenDefault) && !locked;
  const confirmExclusive = () => {
    if (selected && canConfirm) void publish([...rules.filter(rule => ruleKey(rule) !== ruleKey(selected) && !cleared.includes(ruleKey(rule))),
      { ...selected, exclusive: true }], true, wasDefault ? nextDefault : defaults.codex);
  };
  const cancel = <button type="button" className="quiet-button" disabled={saving} onClick={() => change('list')}>Cancel</button>;
  const back = stale ? <button type="button" className="provider-account-back" disabled={saving} onClick={() => change('list')}>
    <ChevronLeft size={15} aria-hidden="true" />Back to assignments</button>
    : <button type="button" className="provider-account-back" disabled={saving} onClick={() => change(
    step === 'exclusiveConfirm' && (conflicts.length > 0 || wasDefault) ? 'exclusiveReview' : step === 'replace' ? 'add' : 'list')}>
    <ChevronLeft size={15} aria-hidden="true" />{step === 'exclusiveConfirm' && (conflicts.length > 0 || wasDefault) ? 'Assignment review' : step === 'replace' ? 'Add assignment' : 'Assignments'}</button>;
  const consequence = (rule: AccountRule) => <>
    <div className="provider-confirmation-panel">
      <strong>Inside {rule.target}</strong>
      <p>Only {display(rule)} can run. This covers current and future repositories and their worktrees.</p>
      <strong>Outside {rule.target}</strong>
      <p>{display(rule)} is blocked everywhere else. There are no repository exceptions or fallback accounts.</p>
    </div>
  </>;
  const inheritedBy = (rule: AccountRule) => rules.find(item => item.scope === 'organization' &&
    item.provider === rule.provider && item.target === organizationOf(rule));

  if (step === 'list') return <section className="provider-detail-section">
    <div className="provider-detail-heading"><h3>Assignments</h3>
      {canAdd && !heldLock && <button className="quiet-button provider-add-trigger" disabled={disabled} onClick={() => { setTarget(''); setScope('organization'); begin('add'); }}>
        <Plus size={14} aria-hidden="true" />Add assignment</button>}</div>
    {!assigned.length && <p>{wasDefault || defaults[provider] === accountId ? 'This account runs unassigned repositories for this provider.' : 'Assign an organization or repository to use this account there.'}</p>}
    {assigned.map(rule => <div key={ruleKey(rule)} className={rule.exclusive ? 'provider-exclusive-rule' : 'provider-assignment-row'}>
      <div className="provider-detail-heading"><div>
        <strong>{rule.target}</strong>
        <p>{rule.exclusive ? 'Organization assignment' : rule.scope === 'organization' ? 'Current and future repositories inherit this assignment.' : inheritedBy(rule)
          ? 'Overrides ' + labelFor(rule.provider, inheritedBy(rule)!.accountId) + ' from ' + organizationOf(rule) : 'Repository assignment'}</p>
      </div>{rule.exclusive ? <span className="provider-exclusive-badge"><Lock size={13} aria-hidden="true" />Exclusive</span>
        : <span className="provider-account-default">{rule.scope === 'organization' ? 'Organization' : inheritedBy(rule) ? 'Override' : 'Repository'}</span>}</div>
      {rule.exclusive ? <><p>Only {display(rule)} can run in this organization. It can’t run anywhere else.</p>
        <p>Applies to current and future repositories and worktrees, with no exceptions.</p>
        <button className="quiet-button" disabled={disabled || !exclusiveReady} onClick={() => begin('unlock', rule)}>Remove exclusivity</button>
        {!exclusiveReady && <p>Update the relay and paired computer to change this exclusive assignment.</p>}
      </> : <div className="provider-account-actions">
        {rule.provider === 'codex' && rule.scope === 'organization' && exclusiveReady && <button className="quiet-button"
          disabled={disabled || !isVerifiedUsableAccount(account, now)} onClick={() => begin(
            exclusivityConflicts(rules, rule).length || wasDefault ? 'exclusiveReview' : 'exclusiveConfirm', rule)}>Make exclusive</button>}
        <button className="quiet-button" disabled={disabled} onClick={() => begin('remove', rule)}>Remove assignment</button>
      </div>}
      {!rule.exclusive && rule.scope === 'organization' && rules.filter(item => item.provider === rule.provider &&
        item.scope === 'repository' && organizationOf(item) === rule.target).map(item =>
        <div key={ruleKey(item)} className="provider-detail-heading provider-assignment-override">
          <div><strong>{item.target}</strong><p>Repository override · {labelFor(item.provider, item.accountId)}</p></div>
          <button className="quiet-button" disabled={disabled} onClick={() => begin('remove', item)}>Review</button>
        </div>)}
    </div>)}
    {assigned.some(rule => !rule.exclusive) && <p className="provider-account-sub">Assigned work pauses if its account is unavailable. To use Claude in a repository already assigned to Codex, add a Claude assignment there too.</p>}
  </section>;

  return <section className="provider-detail-section provider-assignment-step">
    {back}
    {stale && <p role="status">Accounts changed. Go back and review the current assignments before saving.</p>}
    {step === 'add' && <form className="provider-assignment-form" onSubmit={event => {
      event.preventDefault();
      if (locked || !canAdd) return;
      try { void saveAssignment({ scope, target: providerAccountTarget(target, scope), provider, accountId }); }
      catch (cause) { onError(errorText(cause)); }
    }}>
      <h3>Add assignment</h3>
      <div className="provider-login-methods" role="group" aria-label="Assignment scope">
        <button type="button" aria-pressed={scope === 'organization'} disabled={saving} onClick={() => setScope('organization')}>Organization</button>
        <button type="button" aria-pressed={scope === 'repository'} disabled={saving} onClick={() => setScope('repository')}>Repository</button>
      </div>
      <label>{scope === 'organization' ? 'Git host and organization' : 'Repository'}
        <input autoFocus value={target} maxLength={300} onChange={event => setTarget(event.target.value)}
          placeholder={scope === 'organization' ? 'github.com/acme' : 'github.com/acme/app'} required disabled={locked} /></label>
      <p>{scope === 'organization' ? 'The rule includes new repositories. Existing repository overrides keep their assignments.' : 'This repository uses this account instead of its inherited or default account.'}</p>
      <div className="provider-account-actions">{cancel}
        <button type="submit" className="primary-button provider-assignment-submit" aria-label="Save assignment" data-saving={saving}
          disabled={locked || !canAdd || !target.trim()}>
          <span>Save assignment</span>
          {saving && <span aria-hidden="true"><Loader2 size={14} className="spin" />Saving…</span>}
        </button>
        <span className="sr-only" role="status">{saving ? 'Saving assignment…' : ''}</span>
      </div>
    </form>}
    {step === 'replace' && selected && <>
      <h3>Change the assignment for {selected.target}?</h3>
      <p>{display(selected)} replaces the existing {providerTitles[provider]} assignment for this {selected.scope}. Pinned conversations that conflict with the new assignment pause and require a new conversation.</p>
      <div className="provider-account-actions">{cancel}<button className="primary-button" disabled={locked || !canAdd} onClick={() => void saveAssignment(selected)}>Change assignment</button></div>
    </>}
    {step === 'remove' && selected && <>
      <h3>Remove the assignment for {selected.target}?</h3>
      <p>{selected.scope === 'repository' && inheritedBy(selected)
        ? 'This repository will inherit ' + labelFor(provider, inheritedBy(selected)!.accountId) + ' from ' + organizationOf(selected) + '.'
        : 'Other assignments and repository overrides still apply. Where no restriction remains, new conversations use the provider default.'}</p>
      <p>Pinned conversations that conflict with the remaining assignments pause and require a new conversation.</p>
      <div className="provider-account-actions">{cancel}<button className="run-command-button" data-danger="true" disabled={locked}
        onClick={() => void publish(rules.filter(rule => ruleKey(rule) !== ruleKey(selected)))}>Remove assignment</button></div>
    </>}
    {step === 'exclusiveReview' && selected && <>
      <h3>Review assignments</h3>
      <p>Exclusivity for {selected.target} is pending. Changes take effect together after confirmation.</p>
      {conflicts.map(rule => <div className="provider-assignment-row" key={ruleKey(rule)}>
        <div className="provider-detail-heading"><div><strong>{rule.target}</strong>
          <p>{display(rule)} · {rule.exclusive ? 'Exclusive assignment' : organizationOf(rule) === selected.target ? 'Assignment inside this organization' : 'Assignment outside this organization'}</p></div>
          {rule.exclusive ? <span>Remove its exclusivity from that account first.</span>
            : <button className="quiet-button" disabled={locked} onClick={() => setCleared(old => old.includes(ruleKey(rule))
              ? old.filter(key => key !== ruleKey(rule)) : [...old, ruleKey(rule)])}>{cleared.includes(ruleKey(rule)) ? 'Keep rule' : 'Clear rule'}</button>}</div>
        {cleared.includes(ruleKey(rule)) && <p role="status">Will be removed after confirmation.</p>}
      </div>)}
      {wasDefault && <label className="provider-default-select">New Codex default
        <select value={nextDefault} onChange={event => setNextDefault(event.target.value)} disabled={locked}>
          <option value="">Choose another verified account</option>
          {eligibleDefaults.map(item => <option key={item.id} value={item.id}>{accountLabel(item)}</option>)}
        </select>
        {!eligibleDefaults.length && <p>Sign in to another Codex account before making this one exclusive.</p>}
      </label>}
      <div className="provider-account-actions">{cancel}<button className="primary-button" disabled={!canConfirm} onClick={() => change('exclusiveConfirm')}>Review changes</button></div>
    </>}
    {step === 'exclusiveConfirm' && selected && <>
      <h3>Make {selected.target} exclusive?</h3>
      {(cleared.length > 0 || chosenDefault) && <div className="provider-confirmation-panel">
        <strong>Reviewed changes</strong>
        {conflicts.filter(rule => cleared.includes(ruleKey(rule))).map(rule => <p key={ruleKey(rule)}>Remove {display(rule)} from {rule.target}.</p>)}
        {chosenDefault && <p>{accountLabel(chosenDefault)} becomes the Codex default.</p>}
      </div>}
      {consequence(selected)}
      <p>Pinned conversations that conflict with the new rule pause. The computer verifies {accountLabel(account)} before saving.</p>
      <div className="provider-account-actions">{cancel}<button className="primary-button" disabled={!canConfirm} onClick={confirmExclusive}>Make exclusive</button></div>
    </>}
    {step === 'unlock' && selected && <>
      <h3>Remove exclusivity for {selected.target}?</h3>
      <div className="provider-confirmation-panel">
        <strong>Inside {selected.target}</strong><p>{display(selected)} stays assigned to this organization. You can add other provider assignments and repository overrides again.</p>
        <strong>Outside {selected.target}</strong><p>{display(selected)} can be assigned outside this organization. The default remains {labelFor('codex', defaults.codex)}.</p>
      </div>
      <div className="provider-account-actions">{cancel}<button className="run-command-button" data-danger="true" disabled={locked || !exclusiveReady}
        onClick={() => void publish(rules.map(({ exclusive, ...rule }) => ruleKey(rule) === ruleKey(selected) ? rule : { ...rule, ...(exclusive ? { exclusive } : {}) }), true)}>Remove exclusivity</button></div>
    </>}
  </section>;
}
