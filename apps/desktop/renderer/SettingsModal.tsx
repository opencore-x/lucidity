import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { LoaderCircle, RotateCw } from 'lucide-react';
import { findAgentModel, unavailableModelMessage, EFFORT_OPTIONS, type AgentModelOption } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { Modal } from './ui';
import { api, errorText } from './api';

type SettingsProps = {
  workspace: Workspace;
  onClose: () => void;
  onSave: (
    values: Pick<
      Workspace,
      'provider' | 'permissionMode' | 'model' | 'runCommand' | 'effort'
    >,
  ) => Promise<void>;
};

export function SettingsModal({ workspace, onClose, onSave, refresh = false, contextLabel }: SettingsProps & { refresh?: boolean; contextLabel?: string }) {
  const [loaded, setLoaded] = useState<Workspace>();
  const [loadError, setLoadError] = useState('');
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!refresh) return;
    let stale = false;
    void api.request('workspaceSettings', { workspaceId: workspace.id }).then(initial => {
      if (!stale) setLoaded(initial);
    }, cause => {
      if (!stale) setLoadError(errorText(cause));
    });
    return () => { stale = true; };
  }, [workspace.id, refresh, attempt]);
  const initial = refresh ? loaded : workspace;
  return <Modal title={workspace.isolated ? 'Worktree settings' : 'Main settings'} onClose={onClose} className="worktree-settings">
    {contextLabel && <p className="field-hint">{contextLabel}</p>}
    {initial ? <SettingsForm workspace={workspace} initial={initial} onClose={onClose} onSave={onSave} />
      : loadError ? <><p className="form-error" role="alert">{loadError}</p>
        <button type="button" className="quiet-button" onClick={() => { setLoadError(''); setAttempt(value => value + 1); }}>Retry</button></>
      : <p role="status">Loading workspace settings…</p>}
  </Modal>;
}

function SettingsForm({ workspace, initial, onSave, onClose }: SettingsProps & { initial: Workspace }) {
  const [values, setValues] = useState({
    provider: workspace.exclusiveAccount?.id ? 'codex' as const : initial.provider,
    permissionMode: initial.permissionMode,
    model: initial.model || 'default',
    runCommand: initial.runCommand,
    effort: initial.effort ?? 'auto',
  });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [selections, setSelections] = useState<Partial<Record<Workspace['provider'], { model: string; effort: string }>>>({});
  const [catalog, setCatalog] = useState<{ key: string; models: AgentModelOption[]; checking?: boolean; error?: string }>();
  const request = useRef(0);
  const { id, sessions } = workspace;
  const { provider } = values;
  const modelId = useId();
  const catalogKey = JSON.stringify([id, provider, sessions?.[provider]]);
  const currentCatalog = catalog?.key === catalogKey ? catalog : undefined;
  const checking = !currentCatalog || !!currentCatalog.checking;
  const models = currentCatalog?.models ?? [];
  const catalogError = currentCatalog?.error;
  const loadCatalog = useCallback((refresh = false) => {
    const attempt = ++request.current;
    setCatalog(current => ({ key: catalogKey, models: current?.key === catalogKey ? current.models : [], checking: true }));
    const failed = (message: string) => setCatalog(current => ({ key: catalogKey, models: current?.models ?? [], error: message }));
    void api.request('providerModels', { workspaceId: id, provider, ...(refresh ? { refresh: true } : {}) }).then(list => {
      if (attempt !== request.current) return;
      if (!list.length) { failed('No models are available for this agent. Reload models or choose another agent.'); return; }
      setCatalog({ key: catalogKey, models: list });
      setValues(current => {
        if (current.provider !== provider) return current;
        const selected = findAgentModel(list, current.model);
        return selected && current.effort !== 'auto' && !selected.efforts.includes(current.effort)
          ? { ...current, effort: 'auto' } : current;
      });
    }, cause => {
      if (attempt === request.current) failed(errorText(cause));
    });
  }, [id, provider, catalogKey]);
  useEffect(() => {
    loadCatalog();
    return () => { request.current++; };
  }, [loadCatalog]);
  const selectedModel = findAgentModel(models, values.model);
  const unavailable = !checking && !catalogError && !selectedModel;
  const efforts = EFFORT_OPTIONS.filter(option => option.value === 'auto' || selectedModel?.efforts.includes(option.value));
  const effortIndex = Math.max(0, efforts.findIndex(option => option.value === values.effort));
  const effort = efforts[effortIndex]!;
  const canSave = !busy && !checking && !catalogError && !unavailable && !!values.model && workspace.writable;
  return (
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
              disabled={busy || !!workspace.exclusiveAccount}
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
          <div className="model-field" aria-busy={checking}>
            <label htmlFor={modelId}>Model</label>
            <div className="model-input">
              <select
                id={modelId}
                required
                value={values.model}
                disabled={busy || checking || !!catalogError}
                onChange={(event) => {
                  const model = event.target.value;
                  const selected = findAgentModel(models, model);
                  setValues({ ...values, model, effort: values.effort === 'auto' || selected?.efforts.includes(values.effort) ? values.effort : 'auto' });
                }}
              >
                <option value="default">{checking && !models.length ? 'Loading models…' : 'Choose automatically'}</option>
                {values.model !== 'default' && !models.some(model => model.id === values.model) && <option value={values.model}>{values.model} (saved selection)</option>}
                {models.filter(m => m.id !== 'default').map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
              </select>
              <button type="button" className="model-reload icon-button" aria-label="Reload models" title="Reload models"
                disabled={busy || checking} onClick={() => loadCatalog(true)}>
                {checking ? <LoaderCircle size={15} className="worktree-spinner" aria-hidden="true" /> : <RotateCw size={15} aria-hidden="true" />}
              </button>
            </div>
          </div>
        </div>
        {catalogError && <p className="form-error" role="alert">{catalogError}</p>}
        {unavailable && <p className="form-error" role="alert">{unavailableModelMessage(values.model)} <button type="button" className="quiet-button" onClick={() => setValues({ ...values, model: 'default', effort: 'auto' })}>Choose automatically</button></p>}
        <label className="effort-field">
          <span className="effort-heading"><span>Reasoning effort</span><span>{effort.label}</span></span>
          <input type="range" className="effort-range" data-provider={provider} aria-label="Reasoning effort"
            aria-valuetext={effort.label} min={0} max={Math.max(1, efforts.length - 1)} step={1} value={effortIndex}
            disabled={busy || checking || !!catalogError || efforts.length < 2}
            onChange={(event) => {
              const option = efforts[Number(event.target.value)];
              if (option) setValues({ ...values, effort: option.value });
            }} />
        </label>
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
  );
}
