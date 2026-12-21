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
  restoreCodeDraft: (key: string, recoveryKey: string) => void;
}
let writes = Promise.resolve();
let restoreRevision = 0;
const unsavedRecoveries = new Map<string, Record<string, ComputerDraft>>();
const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-drafts-${encodeURIComponent(account)}.json`;
async function readDrafts(account: string): Promise<Record<string, ComputerDraft>> {
  for (const path of [pathFor(account), pathFor(account) + '.tmp']) {
    try {
      const data = JSON.parse(await FileSystem.readAsStringAsync(path));
      if (data && typeof data === 'object') return data;
    } catch {
      /* try the recovery file */
    }
  }
  return {};
}

function writeDrafts(account: string, drafts: Record<string, ComputerDraft>) {
  const path = pathFor(account);
  return FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(drafts))
    .then(() => FileSystem.moveAsync({ from: path + '.tmp', to: path }));
}

function persistDrafts(account: string, drafts: Record<string, ComputerDraft>) {
  writes = writes.then(() => writeDrafts(account, drafts)).catch(() => {});
}

export const useComputerDraftStore = create<DraftState>((set, get) => ({
  account: null,
  hydrated: false,
  drafts: {},
  async activate(account) {
    set({ account, hydrated: false, drafts: {} });
    await writes;
    const drafts = await readDrafts(account);
    if (get().account === account) {
      const current = { ...unsavedRecoveries.get(account), ...get().drafts };
      unsavedRecoveries.delete(account);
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
    if (get().hydrated) persistDrafts(account, next);
  },
  restoreCodeDraft(key, recoveryKey) {
    const { account, hydrated, drafts } = get();
    const current = drafts[key];
    const recovery = drafts[recoveryKey];
    if (!account || !hydrated || !recovery || current?.text || current?.images?.length || current?.codeReply) return;
    const next = { ...drafts, [key]: { ...recovery, restoredAt: ++restoreRevision } };
    delete next[recoveryKey];
    set({ drafts: next });
    persistDrafts(account, next);
  },
}));

async function keepCodeRecovery(account: string, recoveryKey: string,
  recover: (drafts: Record<string, ComputerDraft>) => ComputerDraft | undefined) {
  const store = useComputerDraftStore.getState();
  if (store.account === account) {
    const draft = recover(store.drafts);
    if (draft) store.put(recoveryKey, draft);
    return;
  }
  const pending = writes.then(async () => {
    const unsaved = unsavedRecoveries.get(account);
    const drafts = { ...await readDrafts(account), ...unsaved };
    const draft = recover(drafts);
    if (!draft) return;
    try {
      await writeDrafts(account, { ...drafts, [recoveryKey]: draft });
      unsavedRecoveries.delete(account);
    } catch (error) {
      unsavedRecoveries.set(account, { ...unsaved, [recoveryKey]: draft });
      throw error;
    }
  });
  writes = pending.catch(() => {});
  await pending;
}

export function keepEditedCodeDraft(account: string, recoveryKey: string, draft: ComputerDraft) {
  return keepCodeRecovery(account, recoveryKey, () => draft);
}

/** An inactive account's dictation never enters the active composer's draft store. */
export function keepCodeDictation(account: string, key: string, recoveryKey: string, text: string) {
  return keepCodeRecovery(account, recoveryKey, drafts => {
    if (drafts[key]?.text === text) return;
    const existing = drafts[recoveryKey]?.text;
    return { text: existing ? `${existing}\n\n${text}` : text };
  });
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
      store.put(key, { ...draft, restoredAt: ++restoreRevision });
  });
}
