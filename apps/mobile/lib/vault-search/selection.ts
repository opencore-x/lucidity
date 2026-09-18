import { create } from 'zustand';
import type { ContentMatch } from '@lucidity/shared';
import type { VaultFile } from '../notes/types';

/** Ephemeral navigation intent: private query text never enters a URL/history. */
export const useNoteSearchSelection = create<{
  path: string;
  match?: ContentMatch;
  sequence: number;
}>(() => ({ path: '', sequence: 0 }));

export function selectNoteSearchMatch(file: VaultFile) {
  useNoteSearchSelection.setState((state) => ({
    path: file.path,
    match: file.searchMatch,
    sequence: state.sequence + 1,
  }));
}
