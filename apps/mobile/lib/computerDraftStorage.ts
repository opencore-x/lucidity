import type { StateCreator } from 'zustand';
import type { ComposerImage } from './imageAttachments';
import type { CodeReplyDraft } from './codeMessageReply';

export interface ComputerDraft {
  text: string;
  images?: ComposerImage[];
  codeReply?: CodeReplyDraft;
  restoredAt?: number;
  outboxEditId?: string;
}

type Drafts = Record<string, ComputerDraft>;
let restoreRevision = 0;

export function nextDraftRestoreRevision(): number {
  return ++restoreRevision;
}

export interface ComputerDraftState {
  account: string | null;
  hydrated: boolean;
  drafts: Drafts;
  activate(account: string): Promise<void>;
  put(key: string, draft: ComputerDraft): void;
  restoreCodeDraft(key: string, recoveryKey: string): void;
  stageOutboxEdit(account: string, recoveryKey: string, id: string, draft: ComputerDraft): Promise<boolean>;
  keepCodeDictation(account: string, key: string, recoveryKey: string, text: string): Promise<void>;
}

export function storedComputerDrafts(disk: {
  read(account: string): Promise<Drafts>;
  write(account: string, drafts: Drafts): Promise<void>;
}): StateCreator<ComputerDraftState> {
  return (set, get) => {
    let writes: Promise<unknown> = Promise.resolve();
    let generation = 0;
    let committed: { account: string; drafts: Drafts } | undefined;
    const unsavedRecoveries = new Map<string, Drafts>();
    const serialize = <T,>(action: () => Promise<T>): Promise<T> => {
      const result = writes.then(action);
      writes = result.catch(() => {});
      return result;
    };
    // Persist changes by key. An ordinary composer write queued during a durable
    // edit transfer must preserve the transfer's private recovery entry.
    const read = async (account: string) => committed?.account === account ? committed.drafts : disk.read(account);
    const write = async (account: string, drafts: Drafts) => {
      await disk.write(account, drafts);
      committed = { account, drafts };
    };
    const persist = (account: string, update: (saved: Drafts) => Drafts) =>
      serialize(async () => write(account, update(await read(account))));

    return {
      account: null, hydrated: false, drafts: {},
      async activate(account) {
        const started = ++generation;
        set({ account, hydrated: false, drafts: {} });
        await serialize(async () => {
          const drafts = await disk.read(account).catch(() => undefined);
          if (!drafts) return; // Leave the editor unhydrated until its saved drafts can be loaded.
          committed = { account, drafts };
          if (generation !== started) return;
          const current = { ...unsavedRecoveries.get(account), ...get().drafts };
          unsavedRecoveries.delete(account);
          if (Object.keys(current).length) void persist(account, saved => ({ ...saved, ...current })).catch(() => {});
          set({ drafts: { ...drafts, ...current }, hydrated: true });
        });
      },
      put(key, draft) {
        const { account, drafts, hydrated } = get();
        if (!account) return;
        set({ drafts: { ...drafts, [key]: draft } });
        if (hydrated) void persist(account, saved => ({ ...saved, [key]: draft })).catch(() => {});
      },
      restoreCodeDraft(key, recoveryKey) {
        const { account, hydrated, drafts } = get();
        const current = drafts[key];
        const recovery = drafts[recoveryKey];
        if (!account || !hydrated || !recovery || current?.text || current?.images?.length || current?.codeReply) return;
        const restored: ComputerDraft = { text: recovery.text, images: recovery.images,
          codeReply: recovery.codeReply, restoredAt: nextDraftRestoreRevision() };
        const install = (saved: Drafts): Drafts => {
          const next = { ...saved, [key]: restored };
          delete next[recoveryKey];
          return next;
        };
        set({ drafts: install(drafts) });
        void persist(account, install).catch(() => {});
      },
      stageOutboxEdit(account, recoveryKey, id, draft) {
        const started = generation;
        const current = () => generation === started && get().account === account && get().hydrated;
        return serialize(async () => {
          if (!current()) return false;
          const saved = await read(account);
          if (!current()) return false;
          const previous = saved[recoveryKey];
          if (previous && previous.outboxEditId !== id) return false;
          const staged = previous ?? { ...draft, outboxEditId: id };
          if (!previous) await write(account, { ...saved, [recoveryKey]: staged });
          if (!current()) return false;
          if (get().drafts[recoveryKey] !== staged) set({ drafts: { ...get().drafts, [recoveryKey]: staged } });
          return true;
        });
      },
      async keepCodeDictation(account, key, recoveryKey, text) {
        const recover = (drafts: Drafts): ComputerDraft | undefined => {
          if (drafts[key]?.text === text) return;
          const existing = drafts[recoveryKey]?.text;
          return { text: existing ? `${existing}\n\n${text}` : text };
        };
        if (get().account === account) {
          const draft = recover(get().drafts);
          if (draft) get().put(recoveryKey, draft);
          return;
        }
        await serialize(async () => {
          const unsaved = unsavedRecoveries.get(account);
          const drafts = { ...await read(account), ...unsaved };
          const draft = recover(drafts);
          if (!draft) return;
          try {
            await write(account, { ...drafts, [recoveryKey]: draft });
            unsavedRecoveries.delete(account);
          } catch (error) {
            unsavedRecoveries.set(account, { ...unsaved, [recoveryKey]: draft });
            throw error;
          }
        });
      },
    };
  };
}
