import * as React from 'react';
import {
  CLAUDE_MODEL_OPTIONS,
  EFFORT_LEVELS,
  claudeModelLabel,
} from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';

export interface AgentModelOption {
  id: string;
  label: string;
  efforts: string[];
}
const claudeModels = CLAUDE_MODEL_OPTIONS.map((model) => ({
  id: model.alias,
  label: claudeModelLabel(model.alias),
  efforts: EFFORT_LEVELS.filter((effort) => effort !== 'ultra'),
}));

export function useAgentModels(provider: 'claude' | 'codex', enabled = true) {
  const [remote, setRemote] = React.useState<AgentModelOption[]>([]);
  const [error, setError] = React.useState<string>();
  React.useEffect(() => {
    let disposed = false;
    setRemote([]);
    setError(undefined);
    if (!enabled || provider === 'claude') return;
    const client = getSharedRoomClient();
    if (!client) {
      setError('Connect to Lucid to load Codex models.');
      return;
    }
    void client.listModels(provider).then(
      (models) => {
        if (!disposed) setRemote(models);
      },
      (reason: unknown) => {
        if (!disposed)
          setError(
            reason instanceof Error ? reason.message : 'Could not load models.',
          );
      },
    );
    return () => {
      disposed = true;
    };
  }, [provider, enabled]);
  return { models: provider === 'claude' ? claudeModels : remote, error };
}
