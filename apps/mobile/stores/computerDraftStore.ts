import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import type { ComposerImage } from '@/lib/imageAttachments';
import type { CodeReplyDraft } from '@/lib/codeMessageReply';

export interface ComputerDraft {
  text: string;
  images?: ComposerImage[];
  codeReply?: CodeReplyDraft;
  restoredAt?: number;
}
interface DraftState {
  account: string | null;
  hydrated: boolean;
  drafts: Record<string, ComputerDraft>;
  activate: (account: string) => Promise<void>;
  put: (key: string, draft: ComputerDraft) => void;
}
let writes = Promise.resolve();
let restoreRevision = 0;
const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-drafts-${encodeURIComponent(account)}.json`;
export const useComputerDraftStore = create<DraftState>((set, get) => ({
  account: null,
  hydrated: false,
  drafts: {},
  async activate(account) {
    set({ account, hydrated: false, drafts: {} });
    let drafts: Record<string, ComputerDraft> = {};
    for (const path of [pathFor(account), pathFor(account) + '.tmp']) {
      try {
        const data = JSON.parse(await FileSystem.readAsStringAsync(path));
        if (data && typeof data === 'object') {
          drafts = data;
          break;
        }
      } catch {
        /* try the recovery file */
      }
    }
    if (get().account === account) {
      const current = get().drafts;
      set({ drafts: { ...drafts, ...current }, hydrated: true });
      // Persist edits made while the disk read was in progress.
      const entry = Object.entries(current)[0];
      if (entry) get().put(entry[0], entry[1]);
    }
  },
  put(key, draft) {
    const { account, drafts } = get();
    if (!account) return;
    const next = { ...drafts, [key]: draft };
    set({ drafts: next });
    if (!get().hydrated) return;
    const path = pathFor(account);
    writes = writes
      .then(async () => {
        await FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(next));
        await FileSystem.moveAsync({ from: path + '.tmp', to: path });
      })
      .catch(() => {});
  },
}));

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
      store.put(key, { ...draft, restoredAt: ++restoreRevision });
  });
}
