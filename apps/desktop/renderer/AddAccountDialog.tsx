import { useState } from 'react';
import { Modal } from './ui';
import { Loader2 } from 'lucide-react';
import { ActivityLine, InfoTip, browserTip, oneYearTip, providerNames, relayTokenMessage, type Provider } from './providerAccountParts';

export type AddMethod = 'token' | 'signin' | 'paste' | 'link';
export type AddRequest = { method: AddMethod; label: string; token?: string; createdAt?: number; directory?: string };

export function AddAccountDialog({ provider, computerName, suggestedName, profiles, tokenSupported, tokenBlocked, busy, activity, error, onSubmit, onClose }: {
  provider: Provider; computerName: string; suggestedName: string; profiles: { directory: string; name: string }[];
  tokenSupported: boolean; tokenBlocked: boolean; busy: boolean; activity: string; error: string; onSubmit: (request: AddRequest) => Promise<boolean>; onClose: () => void;
}) {
  const name = providerNames[provider];
  const claude = provider === 'claude';
  const options: { id: AddMethod; title: string; text: string; tip?: { label: string; text: string }; badge?: string; disabled?: boolean }[] = [
    ...(claude && tokenSupported ? [{ id: 'token' as const, title: 'Create a one-year token', badge: 'Recommended', disabled: tokenBlocked,
      text: tokenBlocked ? relayTokenMessage : `Runs claude setup-token on ${computerName} and saves the token in the keychain, so this account stays signed in for a year.`,
      tip: { label: 'About one-year tokens', text: oneYearTip } }] : []),
    { id: 'signin', title: claude ? 'Sign in with your browser' : 'Sign in with ChatGPT',
      text: claude ? `Opens Claude sign-in on ${computerName}. It lasts a few weeks, then you sign in again.` : `Opens OpenAI sign-in. Choose the account you want to connect.`,
      ...(claude ? { tip: { label: 'About browser sign-ins', text: browserTip } } : {}) },
    ...(claude && tokenSupported ? [{ id: 'paste' as const, title: 'Paste a token you already have', disabled: tokenBlocked,
      text: tokenBlocked ? relayTokenMessage : 'For a token you made earlier with claude setup-token. It is checked, then saved in the keychain.' }] : []),
    { id: 'link', title: `Link another ${name} account (existing profile)`,
      text: `Use a ${name} folder that is already signed in on ${computerName}.` },
  ];
  const [method, setMethod] = useState<AddMethod>(() => options.find(option => !option.disabled)!.id);
  const [label, setLabel] = useState(suggestedName);
  const [token, setToken] = useState(''), [created, setCreated] = useState('');
  const [folder, setFolder] = useState(profiles[0]?.directory ?? '');
  const [custom, setCustom] = useState(profiles.length === 0);
  const [working, setWorking] = useState(false);
  const submitLabel = working ? 'Working…' : { token: 'Create token', signin: claude ? 'Continue to sign-in' : 'Continue', paste: 'Check and save', link: 'Link account' }[method];
  const today = new Date().toISOString().slice(0, 10);
  const ready = !!label.trim() && (method !== 'paste' || (token.trim().length >= 20 && !tokenBlocked)) && (method !== 'token' || !tokenBlocked) && (method !== 'link' || !!folder.trim());
  return <Modal title={`Add a ${name} account`} onClose={onClose} className="account-dialog"
    footer={<>
      <button className="quiet-button" type="button" onClick={onClose}>Cancel</button>
      <button className="primary-button" type="submit" form="add-account-form" disabled={!ready || busy || working}>{working && <Loader2 size={14} className="spin" aria-hidden="true" />}{submitLabel}</button>
    </>}>
    <form id="add-account-form" onSubmit={async event => {
      event.preventDefault();
      if (!ready) return;
      setWorking(true);
      try {
        const done = await onSubmit({ method, label: label.trim(), ...(method === 'paste' ? { token: token.trim(), ...(created ? { createdAt: new Date(`${created}T12:00:00`).getTime() } : {}) } : {}), ...(method === 'link' ? { directory: folder.trim() } : {}) });
        if (done) onClose();
      } finally { setWorking(false); }
    }}>
      <p>Connect more than one {name} account, for example a work and a personal one, then choose which repositories use each.</p>
      <div className="add-account-methods" role="radiogroup" aria-label={`How to add a ${name} account`}>
        {options.map(option => <div key={option.id} className="add-account-method" data-selected={method === option.id}>
          <label>
            <input type="radio" name="add-method" checked={method === option.id} disabled={option.disabled} onChange={() => setMethod(option.id)} />
            <span>
              <strong>{option.title}{option.badge && <em>{option.badge}</em>}</strong>
              <small>{option.text}</small>
            </span>
          </label>
          {option.tip && <InfoTip label={option.tip.label}>{option.tip.text}</InfoTip>}
        </div>)}
      </div>
      <div className="add-account-fields">
        <label>Account name<input value={label} onChange={event => setLabel(event.target.value)} maxLength={60} required /></label>
        {method === 'paste' && <>
          <label>Token<input type="password" autoComplete="off" spellCheck={false} value={token} onChange={event => setToken(event.target.value)} placeholder="sk-ant-…" required /></label>
          <label>Created on <small>(optional, shows when it expires)</small><input type="date" value={created} max={today} min={new Date(Date.now() - 365 * 86_400_000).toISOString().slice(0, 10)} onChange={event => setCreated(event.target.value)} /></label>
        </>}
        {method === 'link' && <>
          {profiles.length > 0 && !custom && <label>Found on {computerName}
            <select value={folder} onChange={event => event.target.value === '' ? (setCustom(true), setFolder('')) : setFolder(event.target.value)}>
              {profiles.map(profile => <option key={profile.directory} value={profile.directory}>{profile.name}</option>)}
              <option value="">Another folder…</option>
            </select>
          </label>}
          {(custom || profiles.length === 0) && <label>Folder on {computerName}<input value={folder} onChange={event => setFolder(event.target.value)} placeholder="~/.claude-work" required /></label>}
          {profiles.length === 0 && <small className="add-account-hint">No other signed-in {name} folders were found, so enter the folder yourself.</small>}
        </>}
      </div>
      {working && activity && <ActivityLine text={activity} />}
      {error && <p role="alert" className="settings-error">{error}</p>}
    </form>
  </Modal>;
}
