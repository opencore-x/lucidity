import { useEffect, useState } from 'react';
import { findAgentModel, unavailableModelMessage, EFFORT_LEVELS, type AgentModelOption } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { Modal } from './ui';
import { api, errorText } from './api';

export function SettingsModal({
  workspace,
  onClose,
  onSave,
}: {
  workspace: Workspace;
  onClose: () => void;
  onSave: (
    values: Pick<
      Workspace,
      'provider' | 'permissionMode' | 'model' | 'runCommand' | 'effort'
    >,
  ) => Promise<void>;
}) {
  const [values, setValues] = useState({
    provider: workspace.provider,
    permissionMode: workspace.permissionMode,
    model: workspace.model || 'default',
    runCommand: workspace.runCommand,
    effort: workspace.effort ?? 'auto',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selections, setSelections] = useState<Partial<Record<Workspace['provider'], { model: string; effort: string }>>>({});
  const [catalog, setCatalog] = useState<{ key: string; models: AgentModelOption[]; error?: string }>();
  const [retry, setRetry] = useState(0);
  const catalogKey = JSON.stringify([workspace.id, values.provider, retry]);
  const checking = catalog?.key !== catalogKey;
  const models = checking ? [] : catalog.models;
  const catalogError = checking ? '' : catalog.error;
  useEffect(() => {
    let active = true;
    const provider = values.provider;
    void api.request('providerModels', { workspaceId: workspace.id, provider }).then(list => {
      if (!active) return;
      setCatalog({ key: catalogKey, models: list, error: list.length ? undefined : 'No models are available for this agent. Retry or choose another agent.' });
      setValues(current => {
        if (current.provider !== provider) return current;
        const selected = findAgentModel(list, current.model);
        return selected && current.effort !== 'auto' && !selected.efforts.includes(current.effort)
          ? { ...current, effort: 'auto' } : current;
      });
    }, cause => {
      if (active) setCatalog({ key: catalogKey, models: [], error: errorText(cause) });
    });
    return () => { active = false; };
  }, [workspace.id, values.provider, catalogKey]);
  const selectedModel = findAgentModel(models, values.model);
  const unavailable = !checking && !catalogError && !selectedModel;
  const supportedEfforts = selectedModel?.efforts;
  const efforts = supportedEfforts?.length ? EFFORT_LEVELS.filter((effort) => effort === 'auto' || supportedEfforts.includes(effort)) : EFFORT_LEVELS;
  const canSave = !busy && !checking && !catalogError && !unavailable && !!values.model && workspace.writable;
  return (
    <Modal title={workspace.isolated ? "Worktree settings" : "Main settings"} onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!canSave) return;
          setBusy(true);
          void onSave(values).catch((cause) => {
            setError(errorText(cause));
            setBusy(false);
          });
        }}
      >
        <div className="form-row">
          <label>
            Agent
            <select
              value={values.provider}
              disabled={busy}
              onChange={(event) => {
                const provider = event.target.value as Workspace['provider'];
                setSelections(current => ({ ...current, [values.provider]: { model: values.model, effort: values.effort } }));
                setError('');
                setValues({
                  ...values,
                  provider,
                  ...(selections[provider] ?? { model: 'default', effort: 'auto' }),
                });
              }}
            >
              <option value="codex">Codex</option>
              <option value="claude">Claude</option>
            </select>
          </label>
          <label>
            Effort
            <select value={values.effort} disabled={busy || checking} onChange={(event) => setValues({ ...values, effort: event.target.value })}>
              {efforts.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
            </select>
          </label>
        </div>
        <p className="field-hint">
          Models load from the agent’s login on your paired computer.
        </p>
        <button
          type="button"
          className="quiet-button connection-check"
          disabled={busy || checking}
          onClick={() => setRetry(current => current + 1)}
        >
          {checking ? 'Loading models…' : catalogError ? 'Retry models' : 'Refresh models'}
        </button>
        {!checking && !catalogError && <p className="connection-status">{models.length} models available</p>}
        {catalogError && <p className="form-error" role="alert">{catalogError}</p>}
        <label>
          Model
          <select
            required
            value={values.model}
            disabled={busy || checking || !!catalogError}
            onChange={(event) => {
              const model = event.target.value;
              const selected = findAgentModel(models, model);
              setValues({ ...values, model, effort: values.effort === 'auto' || selected?.efforts.includes(values.effort) ? values.effort : 'auto' });
            }}
          >
            <option value="default">Choose automatically</option>
            {values.model !== 'default' && !models.some(model => model.id === values.model) && <option value={values.model}>{values.model} (saved selection)</option>}
            {models.filter(m => m.id !== 'default').map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
        </label>
        {unavailable && <p className="form-error" role="alert">{unavailableModelMessage(values.model)} <button type="button" className="quiet-button" onClick={() => setValues({ ...values, model: 'default', effort: 'auto' })}>Choose automatically</button></p>}
        <label>
          Run command
          <input
            placeholder="e.g. pnpm dev"
            disabled={busy || !workspace.toolsAvailable}
            value={values.runCommand}
            maxLength={2000}
            onChange={(event) =>
              setValues({ ...values, runCommand: event.target.value })
            }
          />
        </label>
        <p className="field-hint">
          Runs in the working folder when you press Run. Nothing starts
          automatically.
        </p>
        <div className="settings-path">
          <span className="section-label">Working folder</span>
          <code>{workspace.path}</code>
        </div>
        {error && (
          <p className="form-error" role="alert">
            {error}
          </p>
        )}
        <footer>
          <button type="button" className="quiet-button" onClick={onClose}>
            Cancel
          </button>
          <button className="primary-button" disabled={!canSave}>
            {busy ? 'Saving…' : values.provider !== workspace.provider ? 'Save and switch agent' : 'Save settings'}
          </button>
        </footer>
      </form>
    </Modal>
  );
}
