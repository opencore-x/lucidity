import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import { nextDraftRestoreRevision, storedComputerDrafts, type ComputerDraft, type ComputerDraftState } from '@/lib/computerDraftStorage';
import { replaceCommittedFile, type CommittedFileOperations } from '@/lib/outboxStorage';

export type { ComputerDraft };

const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-drafts-${encodeURIComponent(account)}.json`;
const files: CommittedFileOperations = {
  exists: async path => (await FileSystem.getInfoAsync(path)).exists,
  read: path => FileSystem.readAsStringAsync(path),
  write: (path, contents) => FileSystem.writeAsStringAsync(path, contents),
  move: (from, to) => FileSystem.moveAsync({ from, to }),
  remove: path => FileSystem.deleteAsync(path, { idempotent: true }),
};

export const useComputerDraftStore = create<ComputerDraftState>(storedComputerDrafts({
  async read(account) {
    const path = pathFor(account);
    let failure: unknown;
    for (const source of [path, path + '.previous', path + '.tmp']) {
      try {
        if (!(await files.exists(source))) continue;
        const drafts = JSON.parse(await files.read(source));
        if (drafts && typeof drafts === 'object' && !Array.isArray(drafts)) return drafts;
        throw new Error('Could not read the saved drafts.');
      } catch (error) {
        failure = error;
      }
    }
    if (failure) throw failure;
    return {};
  },
  write: (account, drafts) => replaceCommittedFile(pathFor(account), JSON.stringify(drafts), files),
}));

export function keepCodeDictation(account: string, key: string, recoveryKey: string, text: string) {
  return useComputerDraftStore.getState().keepCodeDictation(account, key, recoveryKey, text);
}

/** Restore after the submit handler clears its field, without replacing newer edits/accounts. */
export function restoreRejectedDraft(
  key: string,
  draft: ComputerDraft,
  account = useComputerDraftStore.getState().account
) {
  queueMicrotask(() => {
    const store = useComputerDraftStore.getState();
    if (store.account !== account) return;
    const current = store.drafts[key];
    if (!current?.text && !current?.images?.length && !current?.codeReply)
      store.put(key, { ...draft, restoredAt: nextDraftRestoreRevision() });
  });
}
