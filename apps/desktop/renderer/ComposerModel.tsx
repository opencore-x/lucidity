import { useEffect, useRef, useState } from 'react';
import { ChevronDown } from 'lucide-react';
import type { AgentModelOption } from '@lucidity/shared';
import type { Workspace } from '../src/protocol';
import { api } from './api';

export function ComposerModel({ workspace, onClick }: { workspace: Workspace; onClick: () => void }) {
  const { id, provider, model, effort } = workspace;
  const automatic = !model || model === 'default';
  const needsCatalog = !workspace.historyLoading && (automatic || (provider === 'claude' && /^(opus|sonnet|haiku)(\[1m\])?$/.test(model)));
  const key = JSON.stringify([id, provider]);
  const cache = useRef(new Map<string, Promise<AgentModelOption[]>>());
  const [catalog, setCatalog] = useState<{ key: string; models: AgentModelOption[] }>();
  useEffect(() => {
    if (!needsCatalog) return;
    let active = true;
    let request = cache.current.get(key);
    if (!request) {
      request = api.request('providerModels', { workspaceId: id, provider }).catch(() => {
        cache.current.delete(key);
        return [];
      });
      // Keep discovery bounded as conversations are opened. It never runs inference.
      if (cache.current.size >= 20) cache.current.delete(cache.current.keys().next().value!);
      cache.current.set(key, request);
    }
    void request.then(models => { if (active) setCatalog({ key, models }); });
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
