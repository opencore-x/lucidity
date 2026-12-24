import type { StateCreator } from 'zustand';
import { isOutboxEdit, type OutboxEdit, type OutboxItem } from './outbox';

interface OutboxDisk {
  read(account: string): Promise<OutboxItem[]>;
  write(account: string, items: OutboxItem[]): Promise<void>;
}

export interface CommittedFileOperations {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, contents: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}

export async function replaceCommittedFile(path: string, contents: string, files: CommittedFileOperations) {
  const staged = path + '.pending';
  const previous = path + '.previous';
  try {
    await files.write(staged, contents);
    // Keep a readable committed copy if iOS removes the destination while moving files.
    if (await files.exists(path)) await files.move(path, previous);
    await files.move(staged, path);
  } catch (error) {
    await files.remove(staged).catch(() => {});
    throw error;
  }
  await files.remove(previous).catch(() => {});
}

export function fileOutbox(pathFor: (account: string) => string, files: CommittedFileOperations): OutboxDisk {
  return {
    async read(account) {
      const path = pathFor(account);
      // A staged write never counts as committed. Older versions used .tmp for recovery.
      for (const source of [path, path + '.previous', path + '.tmp']) {
        if (!(await files.exists(source))) continue;
        const data = JSON.parse(await files.read(source));
        if (!Array.isArray(data)) throw new Error('Could not load the saved outbox.');
        return data;
      }
      return [];
    },
    write: (account, items) => replaceCommittedFile(pathFor(account), JSON.stringify(items), files),
  };
}

export interface OutboxState {
  account: string | null;
  generation: number;
  hydrated: boolean;
  items: OutboxItem[];
  edits: OutboxEdit[];
  progress: Record<string, string>;
  activate(account: string | null): Promise<void>;
  add(item: OutboxItem): Promise<void>;
  patch(id: string, patch: Partial<OutboxItem>): Promise<void>;
  remove(id: string): Promise<void>;
  takeUnsent(id: string, key: string, computerId: string, canEdit: () => boolean): Promise<OutboxEdit>;
  finishEdit(edit: OutboxEdit): Promise<void>;
  report(id: string, text: string | undefined): void;
}

export function storedOutbox(disk: OutboxDisk): StateCreator<OutboxState> {
  return (set, get) => {
    let writes: Promise<unknown> = Promise.resolve();
    const serialize = <T,>(action: () => Promise<T>): Promise<T> => {
      const result = writes.then(action);
      writes = result.catch(() => {});
      return result;
    };
    const split = (records: OutboxItem[]) => ({
      items: records.filter(item => !isOutboxEdit(item)),
      edits: records.filter(isOutboxEdit),
    });
    const change = (update: (items: OutboxItem[]) => OutboxItem[], returnAfterScopeChange = false) => {
      const { account, generation } = get();
      const check = () => {
        if (!account || get().generation !== generation || !get().hydrated)
          throw new Error('Your sign-in or outbox changed. Your draft is kept.');
        return account;
      };
      return serialize(async () => {
        const owner = check();
        const previous = [...get().items, ...get().edits];
        const records = update(previous);
        if (records === previous) return;
        try { await disk.write(owner, records); }
        catch { throw new Error('Could not save this message on your phone. Your draft is kept.'); }
        if (returnAfterScopeChange && get().generation !== generation) return;
        check();
        set(split(records));
      });
    };
    return {
      account: null, generation: 0, hydrated: false, items: [], edits: [], progress: {},
      async activate(account) {
        if (get().account === account && get().hydrated) return;
        const generation = get().generation + 1;
        set({ account, generation, hydrated: false, items: [], edits: [], progress: {} });
        if (!account) return;
        await serialize(async () => {
          const items = await disk.read(account);
          if (get().generation === generation) set({ ...split(items), hydrated: true });
        });
      },
      add: item => change(items => items.some(saved => saved.id === item.id) ? items : [...items, item]),
      patch: (id, patch) => change(items => {
        const saved = items.find(item => item.id === id && !isOutboxEdit(item));
        if (!saved) return items;
        const next = { ...saved, ...patch };
        if (saved.sent?.frozen && (JSON.stringify(next.sent) !== JSON.stringify(saved.sent) ||
            next.id !== saved.id || next.key !== saved.key || next.computerId !== saved.computerId ||
            next.revision !== saved.revision || next.repoId !== saved.repoId || next.text !== saved.text))
          throw new Error('The verified saved message cannot change after dispatch.');
        if (saved.sent && !saved.sent.frozen && next.sent?.frozen)
          throw new Error('An attempted message cannot change its delivery authorization.');
        return items.map(item => item === saved ? next : item);
      }),
      async remove(id) {
        const generation = get().generation;
        await change(items => items.some(item => item.id === id && !isOutboxEdit(item))
          ? items.filter(item => item.id !== id || isOutboxEdit(item)) : items);
        if (get().generation === generation) get().report(id, undefined);
      },
      async takeUnsent(id, key, computerId, canEdit) {
        let withdrawn: OutboxEdit | undefined;
        const generation = get().generation;
        await change(items => {
          const item = items.find(saved => !isOutboxEdit(saved) && saved.id === id && saved.key === key && saved.computerId === computerId);
          if (!item || !canEdit()) throw new Error('The queued message or your draft changed. Try again.');
          if (item.sent) throw new Error('This message may already be on your computer. Check the conversation before editing it.');
          if (items.some(saved => isOutboxEdit(saved) && saved.computerId === computerId && saved.editDraftKey === key))
            throw new Error('A queued edit is already being recovered.');
          const edit: OutboxEdit = { ...item, key: 'queued-code-edit', editDraftKey: key };
          withdrawn = edit;
          return items.map(saved => saved === item ? edit : saved);
        }, true);
        if (get().generation === generation) get().report(id, undefined);
        return withdrawn!;
      },
      finishEdit: edit => change(items => items.includes(edit) ? items.filter(item => item !== edit) : items),
      report(id, text) {
        if (!get().items.some(item => item.id === id) && text) return;
        const progress = { ...get().progress };
        if (text) progress[id] = text;
        else delete progress[id];
        set({ progress });
      },
    };
  };
}
