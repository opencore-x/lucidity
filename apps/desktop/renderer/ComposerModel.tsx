import { ChevronDown } from 'lucide-react';
import type { Workspace } from '../src/protocol';

export function ComposerModel({ workspace, disabled, onClick }: { workspace: Workspace; disabled?: boolean; onClick: () => void }) {
  const { provider, model, effort, selectedModel: selected } = workspace;
  const automatic = !model || model === 'default';
  const name = selected?.resolvedId || (selected?.id !== 'default' ? selected?.label : undefined)
    || (!automatic ? model : `${provider === 'claude' ? 'Claude' : 'Codex'} default`);
  // A catalog recommendation does not determine the effort used for an automatic turn.
  const level = effort || 'auto';
  const providerName = provider === 'codex' ? 'Codex' : 'Claude';
  const display = workspace.exclusiveAccount?.id && !name.startsWith(providerName) ? `${providerName} · ${name}` : name;
  const blocked = !!workspace.exclusiveAccount && workspace.exclusiveAccount.state !== 'ready';
  return <button className="mode-button" disabled={blocked || disabled} title={`${providerName} · ${selected?.resolvedId || selected?.id || name} · ${level}${automatic ? ' · Provider default' : ''}`} aria-label="Model and effort" onClick={onClick}>
    <span>{display}</span>
    <span className="model-effort">{level.replaceAll('_', ' ')}</span>
    <ChevronDown size={11} />
  </button>;
}
