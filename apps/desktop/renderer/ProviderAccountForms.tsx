import { useState } from 'react';

export function AddProviderProfile({ computerName, suggestedName, profiles, linking, disabled, onSubmit, onCancel }: {
  computerName: string; suggestedName: string; profiles: { directory: string; name: string }[];
  linking: boolean; disabled: boolean; onSubmit: (label: string, directory?: string) => Promise<unknown>; onCancel: () => void;
}) {
  const [label, setLabel] = useState(suggestedName);
  const [directory, setDirectory] = useState(profiles[0]?.directory ?? '');
  const [custom, setCustom] = useState(!profiles.length);
  return <form className="provider-inline-form provider-add-account" onSubmit={event => {
    event.preventDefault();
    if (!disabled && label.trim() && (!linking || directory.trim())) void onSubmit(label.trim(), linking ? directory.trim() : undefined);
  }}>
    <label>Account name<input autoFocus required maxLength={60} value={label} disabled={disabled}
      onChange={event => setLabel(event.target.value)} /></label>
    {linking && (custom ? <label>Profile folder on {computerName}<input required value={directory} disabled={disabled}
      onChange={event => setDirectory(event.target.value)} /></label> : <label>Profile on {computerName}
      <select value={directory} disabled={disabled} onChange={event => {
        setDirectory(event.target.value);
        if (!event.target.value) setCustom(true);
      }}>
        {profiles.map(profile => <option key={profile.directory} value={profile.directory}>{profile.name}</option>)}
        <option value="">Enter a different folder</option>
      </select></label>)}
    <button type="button" className="quiet-button" disabled={disabled} onClick={onCancel}>Cancel</button>
    <button className="primary-button" disabled={disabled || !label.trim() || (linking && !directory.trim())}>{linking ? 'Link profile' : 'Continue'}</button>
  </form>;
}

export function PasteProviderToken({ disabled, onSubmit, onCancel }: {
  disabled: boolean; onSubmit: (token: string, createdAt?: number) => Promise<unknown>; onCancel: () => void;
}) {
  const [token, setToken] = useState('');
  const [created, setCreated] = useState('');
  return <form className="provider-inline-form" onSubmit={event => {
    event.preventDefault();
    if (!disabled && token.trim().length >= 20) void onSubmit(token.trim(), created ? new Date(`${created}T12:00:00`).getTime() : undefined);
  }}>
    <label>Token<input autoFocus type="password" autoComplete="off" spellCheck={false} required
      value={token} maxLength={500} disabled={disabled} onChange={event => setToken(event.target.value)} /></label>
    <label>Date created (optional)<input type="date" value={created} disabled={disabled}
      max={new Date().toISOString().slice(0, 10)} onChange={event => setCreated(event.target.value)} /></label>
    <button className="quiet-button" type="button" disabled={disabled} onClick={onCancel}>Cancel</button>
    <button className="primary-button" disabled={disabled || token.trim().length < 20}>Check and save</button>
  </form>;
}
