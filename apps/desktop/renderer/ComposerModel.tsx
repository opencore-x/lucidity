import { ChevronDown } from 'lucide-react';
import type { Workspace } from '../src/protocol';

export function ComposerModel({ workspace, onClick }: { workspace: Workspace; onClick: () => void }) {
  const { provider, model, effort, selectedModel: selected } = workspace;
  const automatic = !model || model === 'default';
  const name = selected?.resolvedId || (selected?.id !== 'default' ? selected?.label : undefined)
    || (!automatic ? model : `${provider === 'claude' ? 'Claude' : 'Codex'} default`);
  return <button className="mode-button" title={`Model and effort${automatic ? ' · Provider default' : ''}`} aria-label="Model and effort" onClick={onClick}>
    <span>{name}</span>
    <span className="model-effort">{(effort || 'auto').replaceAll('_', ' ')}</span>
    <ChevronDown size={11} />
  </button>;
}
