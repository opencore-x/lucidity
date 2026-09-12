import * as React from 'react';
import type { AgentModelOption } from '@lucidity/shared';
import { getSharedRoomClient } from '@/lib/roomClient';

export function useAgentModels(provider: 'claude' | 'codex', enabled = true) {
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0);
  const request = React.useMemo(
    () => ({ provider, enabled, revision }),
    [provider, enabled, revision]
  );
  const [result, setResult] = React.useState<{
    request: typeof request;
    models: AgentModelOption[];
    error?: string;
  }>();
  React.useEffect(() => {
    if (!request.enabled) return;
    let disposed = false;
    const discover = async () => {
      const client = getSharedRoomClient();
      if (!client) throw new Error('Connect to Lucid to load models.');
      return client.listModels(request.provider);
    };
    void discover().then(
      (models) => {
        if (!disposed)
          setResult({
            request,
            models,
            error: models.length ? undefined : 'No models are available for this account.',
          });
      },
      (reason: unknown) => {
        if (!disposed)
          setResult({
            request,
            models: [],
            error: reason instanceof Error ? reason.message : 'Could not load models.',
          });
      }
    );
    return () => {
      disposed = true;
    };
  }, [request]);
  const current = result?.request === request ? result : undefined;
  return {
    models: current?.models ?? [],
    error: current?.error,
    loading: enabled && !current,
    refresh,
  };
}
