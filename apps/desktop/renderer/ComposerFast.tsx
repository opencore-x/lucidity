import { useEffect, useState } from 'react';
import { Zap } from 'lucide-react';
import type { FastChoice, Provider, Workspace } from '../src/protocol';
import { api } from './api';
import { ComposerToolButton } from './ComposerToolButton';
import './composerFast.css';

function matches(a: FastChoice, b?: FastChoice) {
  return a.scope === b?.scope && a.provider === b.provider && a.model === b.model;
}

export function useComposerFast(workspace: Workspace | undefined, workspaces: Workspace[]) {
  const { id, provider, modelScope, fastOption: option } = workspace ?? {};
  const [choices, setChoices] = useState(() => new Map<string, FastChoice>());
  // The same catalog supplies the model label and Fast eligibility, including pinned accounts.
  useEffect(() => {
    if (id && provider && modelScope) void api.request('providerModels', { workspaceId: id, provider }).catch(() => {});
  }, [id, provider, modelScope]);
  useEffect(() => {
    if (!choices.size) return;
    const valid = new Map<string, FastChoice>();
    for (const ws of workspaces) {
      const choice = choices.get(ws.id);
      if (choice && matches(choice, ws.fastOption)) valid.set(ws.id, choice);
    }
    if (valid.size !== choices.size) setChoices(valid);
  }, [choices, workspaces]);
  const enabled = id && option && matches(option, choices.get(id));
  const toggle = () => {
    if (!id || !option) return;
    const next = new Map(choices);
    if (enabled) next.delete(id);
    else next.set(id, option);
    setChoices(next);
  };
  return { option, toggle, input: enabled ? { fastMode: option } : {} };
}

export function ComposerFast({ provider, enabled, toggle }: { provider: Provider; enabled: boolean; toggle(): void }) {
  return <ComposerToolButton className="icon-button composer-fast-trigger" aria-label="Fast mode" aria-pressed={enabled}
    hint={provider === 'claude' ? 'Fast mode · Requires usage credits' : 'Fast mode · May cost more'} onClick={toggle}>
    <Zap size={16} fill={enabled ? 'currentColor' : 'none'} aria-hidden="true" />
  </ComposerToolButton>;
}
