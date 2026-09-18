import * as React from 'react';
import { AppState } from 'react-native';
import type { VaultFile } from '@/lib/notes/types';
import type { NotesSearchController, NotesSearchState } from '@/lib/vault-search/notes-controller';

const empty: NotesSearchState = { version: 0, indexing: false, pending: 0, total: 0 };
const noSubscribe = () => () => {};
const emptySnapshot = () => empty;

/** Used by browser and drawer; the injected source keeps visual fixtures isolated. */
export function useVaultSearch(
  source: NotesSearchController | undefined,
  query: string,
  files: VaultFile[],
  enabled = true
) {
  const state = React.useSyncExternalStore(
    source?.subscribe ?? noSubscribe,
    source?.getSnapshot ?? emptySnapshot
  );
  const [result, setResult] = React.useState<{
    query: string;
    version: number;
    files: VaultFile[];
  }>();
  const [error, setError] = React.useState<string>();
  React.useEffect(() => {
    if (!source || !enabled) return;
    void source.refresh();
    const subscription = AppState.addEventListener('change', (phase) => {
      if (phase === 'active') void source.refresh();
    });
    return () => subscription.remove();
  }, [source, files, enabled]);
  React.useEffect(() => {
    if (!source || !enabled || !query.trim()) {
      setResult(undefined);
      setError(undefined);
      return;
    }
    let current = true;
    const timer = setTimeout(() => {
      void source
        .search(query)
        .then((files) => {
          if (current) {
            setResult({ query, version: state.version, files });
            setError(undefined);
          }
        })
        .catch(() => {
          if (current) setError('Search could not finish. Try again.');
        });
    }, 120);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [source, enabled, query, state.version]);
  return {
    files: result?.query === query && result.version === state.version ? result.files : [],
    busy:
      !!source &&
      !!query.trim() &&
      !error &&
      !state.error &&
      (state.indexing || result?.query !== query || result.version !== state.version),
    pending: state.pending,
    error: error ?? state.error,
  };
}
