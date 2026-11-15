import { useEffect, useState, type SetStateAction } from 'react';
import type { Changes, FileIndex } from '../src/protocol';
import { fileIndexes, gitStatuses } from './fileResources';
import { api, errorText } from './api';

interface State { workspaceId?: string; index?: FileIndex; changes?: Changes; fileError?: string; gitError?: string; refreshing?: boolean }
const cached = (workspaceId?: string): State => ({ workspaceId,
  index: workspaceId ? fileIndexes.peek(workspaceId) : undefined,
  changes: workspaceId ? gitStatuses.peek(workspaceId) : undefined });
const empty: string[] = [];

export function useWorkspaceFiles(workspaceId: string | undefined, available: boolean, visible = true) {
  const [state, setState] = useState<State>(() => cached(workspaceId));
  const [refreshVersion, setRefreshVersion] = useState(0);
  // Select the next repository's cached tree on the first render, before effects.
  const current = state.workspaceId === workspaceId ? state : cached(workspaceId);
  useEffect(() => {
    let stale = false;
    setState(cached(workspaceId));
    if (!workspaceId || !available || !visible) return;
    const update = (patch: Partial<State>) => {
      if (!stale) setState(value => {
        if (value.workspaceId === workspaceId && Object.entries(patch).every(([key, next]) => value[key as keyof State] === next)) return value;
        return { ...(value.workspaceId === workspaceId ? value : cached(workspaceId)), ...patch };
      });
    };
    const refresh = () => {
      if (document.hidden) return;
      update({ refreshing: true });
      void fileIndexes.load(workspaceId, async () => {
        const next = await api.request('files', { workspaceId }), previous = fileIndexes.peek(workspaceId);
        return previous && JSON.stringify(previous.directories) === JSON.stringify(next.directories) && previous.truncated === next.truncated && previous.paths.length === next.paths.length
          && previous.paths.every((path, i) => path === next.paths[i]) ? previous : next;
      })
        .then(index => update({ index: fileIndexes.peek(workspaceId) ?? index, fileError: undefined }))
        .catch(cause => update({ fileError: errorText(cause) }));
      void gitStatuses.load(workspaceId, async () => {
        const next = await api.request('changes', { workspaceId }), previous = gitStatuses.peek(workspaceId);
        return previous && JSON.stringify(previous) === JSON.stringify(next) ? previous : next;
      })
        .then(changes => update({ changes, gitError: undefined, refreshing: false }))
        .catch(cause => update({ gitError: errorText(cause), refreshing: false }));
    };
    refresh();
    const timer = setInterval(refresh, 10_000);
    document.addEventListener('visibilitychange', refresh);
    return () => { stale = true; clearInterval(timer); document.removeEventListener('visibilitychange', refresh); };
  }, [workspaceId, available, visible, refreshVersion]);

  function setFiles(action: SetStateAction<string[]>) {
    if (!workspaceId) return;
    const index = fileIndexes.peek(workspaceId) ?? { paths: empty, truncated: false };
    const next = { ...index, paths: typeof action === 'function' ? action(index.paths) : action };
    fileIndexes.set(workspaceId, next);
    setState(value => ({ ...(value.workspaceId === workspaceId ? value : cached(workspaceId)), index: next }));
  }
  function addFolder(path: string) {
    if (!workspaceId) return;
    const index = fileIndexes.peek(workspaceId) ?? { paths: empty, truncated: false };
    const next = { ...index, directories: [...new Set([...(index.directories ?? []), path])].sort() };
    fileIndexes.set(workspaceId, next);
    setState(value => ({ ...(value.workspaceId === workspaceId ? value : cached(workspaceId)), index: next }));
  }
  return { files: current.index?.paths ?? empty, directories: current.index?.directories ?? empty, addFolder, setFiles, truncated: current.index?.truncated ?? false,
    changes: current.changes, fileError: current.fileError, gitError: current.gitError,
    refreshing: current.refreshing ?? false, refresh: () => setRefreshVersion(value => value + 1),
    fileStatus: current.index ? 'ready' : current.fileError ? 'error' : 'loading',
    gitStatus: current.changes ? 'ready' : current.gitError ? 'error' : 'loading' } as const;
}
