import { useEffect, useState } from 'react';
import { findAgentModel, unavailableModelMessage, EFFORT_OPTIONS, type AgentModelOption, type DaemonConfigView, type DaemonConfigPatch } from '@lucidity/shared';
import { api, errorText } from './api';
import { SettingRow } from './settingsUi';

export function LegacyDefaultModelSettings({ computerId, role, config, onChange, disabled }: {
  computerId: string; role: 'chat' | 'code'; config: DaemonConfigView;
  onChange: (patch: DaemonConfigPatch) => void; disabled: boolean;
}) {
  const provider = config[`${role}Provider`] ?? 'claude', model = config[`${role}Model`], effort = config[`${role}Effort`];
  const [catalog, setCatalog] = useState<{ key: string; models: AgentModelOption[] }>();
  const [error, setError] = useState(''), [retry, setRetry] = useState(0), [loading, setLoading] = useState(true);
  const catalogKey = `${computerId}:${provider}`;
  useEffect(() => {
    let active = true; setLoading(true); setError('');
    void api.request('computerModels', { computerId, provider }).then(models => {
      if (active) setCatalog({ key: catalogKey, models });
    }, cause => { if (active) setError(errorText(cause)); }).finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, [computerId, provider, catalogKey, retry]);
  const models = catalog?.key === catalogKey ? catalog.models : [];
  const find = (id: string) => findAgentModel(models, id);
  const selected = find(model);
  const choices = [{ id: 'default', label: 'Choose automatically' }, ...models.filter(m => m.id !== 'default')];
  if (!choices.some(m => m.id === model)) choices.push({ id: model, label: `${model} (saved selection)` });
  return <section className="settings-section">
    <h3>{role === 'chat' ? 'Chat & Voice' : 'Coding'}</h3>
    <p className="settings-section-description">{role === 'chat' ? 'Powers Ask Lucid and voice conversations.' : 'Powers repository coding, daily briefings and weekly reviews. Activity summaries use the agent in each coding conversation.'} Defaults apply to new conversations. Existing conversations keep their provider.</p>
    <fieldset disabled={disabled}>
      <SettingRow label="Provider" htmlFor={`${role}-provider`}>
        <select id={`${role}-provider`} value={provider} onChange={e => onChange({ [`${role}Provider`]: e.target.value, [`${role}Model`]: 'default', [`${role}Effort`]: 'auto' })}>
          <option value="claude">Claude</option><option value="codex">Codex</option>
        </select>
      </SettingRow>
      <SettingRow label="Model" htmlFor={`${role}-model`} description={loading ? 'Loading available models…' : selected?.description}>
        <select id={`${role}-model`} value={model} disabled={loading} onChange={e => {
          const next = find(e.target.value);
          const validEffort = effort === 'auto' || next?.efforts.includes(effort) ? effort : 'auto';
          onChange({ [`${role}Model`]: e.target.value, [`${role}Effort`]: validEffort });
        }}>{choices.map(m => <option value={m.id} key={m.id}>{m.label}</option>)}</select>
      </SettingRow>
      <SettingRow label="Reasoning effort" htmlFor={`${role}-effort`}>
        <select id={`${role}-effort`} value={effort} disabled={loading} onChange={e => onChange({ [`${role}Effort`]: e.target.value })}>
          {EFFORT_OPTIONS.filter(option => option.value === 'auto' || option.value === effort || selected?.efforts.includes(option.value)).map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select>
      </SettingRow>
    </fieldset>
    {!loading && !error && !selected && <p className="settings-error" role="alert">{unavailableModelMessage(model)} <button className="settings-link" disabled={disabled} onClick={() => onChange({ [`${role}Model`]: 'default', [`${role}Effort`]: 'auto' })}>Choose automatically</button></p>}
    {error && <p className="settings-error" role="alert">{error} <button className="settings-link" onClick={() => setRetry(n => n + 1)}>Retry models</button></p>}
  </section>;
}
