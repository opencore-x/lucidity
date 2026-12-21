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
  restoreDictation: (key: string, recoveryKey: string) => void;
}
let writes = Promise.resolve();
let restoreRevision = 0;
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
    if (get().hydrated) persistDrafts(account, next);
  },
  restoreDictation(key, recoveryKey) {
    const { account, hydrated, drafts } = get();
    const current = drafts[key];
    const text = drafts[recoveryKey]?.text;
    if (!account || !hydrated || !text || current?.text || current?.images?.length || current?.codeReply) return;
    const next = { ...drafts, [key]: { text, restoredAt: ++restoreRevision } };
    delete next[recoveryKey];
    set({ drafts: next });
    persistDrafts(account, next);
  },
}));

/** An inactive account's dictation never enters the active composer's draft store. */
export async function keepCodeDictation(account: string, key: string, recoveryKey: string, text: string) {
  const recovery = (drafts: Record<string, ComputerDraft>) => ({
    text: drafts[recoveryKey]?.text ? `${drafts[recoveryKey].text}\n\n${text}` : text,
  });
  const store = useComputerDraftStore.getState();
  if (store.account === account) {
    if (store.drafts[key]?.text !== text) store.put(recoveryKey, recovery(store.drafts));
    return;
  }
  const pending = writes.then(async () => {
    const drafts = await readDrafts(account);
    if (drafts[key]?.text !== text) await writeDrafts(account, { ...drafts, [recoveryKey]: recovery(drafts) });
  });
  writes = pending.catch(() => {});
  await pending;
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
