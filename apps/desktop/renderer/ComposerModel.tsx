import { useEffect, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AgentModelOption } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { api } from './api';

export function ComposerModel({ workspace, onClick }: { workspace: Workspace; onClick: () => void }) {
  const { id, provider, model, effort } = workspace;
  const automatic = !model || model === 'default';
  const needsCatalog = !workspace.historyLoading && (automatic || (provider === 'claude' && /^(opus|sonnet|haiku)(\[1m\])?$/.test(model)));
  const key = JSON.stringify([id, provider, workspace.sessions?.[provider]]);
  const [catalog, setCatalog] = useState<{ key: string; models: AgentModelOption[] }>();
  useEffect(() => {
    if (!needsCatalog) return;
    let active = true;
    void api.request('providerModels', { workspaceId: id, provider }).then(
      models => { if (active) setCatalog({ key, models }); },
      () => { if (active) setCatalog({ key, models: [] }); },
    );
    return () => { active = false; };
  }, [id, provider, key, needsCatalog]);
  const models = catalog?.key === key ? catalog.models : [];
  const selected = automatic
    ? models.find(option => option.isDefault) ?? models.find(option => option.id === 'default')
    : models.find(option => option.id === model || option.resolvedId === model);
  const name = selected?.resolvedId || (selected?.id !== 'default' ? selected?.label : undefined)
    || (!automatic ? model : `${provider === 'claude' ? 'Claude' : 'Codex'} default`);
  return <button className="mode-button" title={`Model and effort${automatic ? ' · Provider default' : ''}`} aria-label="Model and effort" onClick={onClick}>
    <span>{name}</span>
    <span className="model-effort">{(effort || 'auto').replaceAll('_', ' ')}</span>
    <ChevronDown size={11} />
  </button>;
}
