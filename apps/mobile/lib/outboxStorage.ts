import type { StateCreator } from 'zustand';
import type { OutboxItem } from './outbox';

interface OutboxDisk {
  read(account: string): Promise<OutboxItem[]>;
  write(account: string, items: OutboxItem[]): Promise<void>;
}

export function fileOutbox(pathFor: (account: string) => string, files: {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, contents: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
  remove(path: string): Promise<void>;
}): OutboxDisk {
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
    async write(account, items) {
      const path = pathFor(account);
      const staged = path + '.pending';
      const previous = path + '.previous';
      try {
        await files.write(staged, JSON.stringify(items));
        // On iOS, moving onto an existing file removes the destination first.
        // Keep the committed copy readable if installing the staged file fails.
        if (await files.exists(path)) await files.move(path, previous);
        await files.move(staged, path);
      } catch (error) {
        await files.remove(staged).catch(() => {});
        throw error;
      }
      await files.remove(previous).catch(() => {});
    },
  };
}

export interface OutboxState {
  account: string | null;
  generation: number;
  hydrated: boolean;
  items: OutboxItem[];
  progress: Record<string, string>;
  activate(account: string | null): Promise<void>;
  add(item: OutboxItem): Promise<void>;
  patch(id: string, patch: Partial<OutboxItem>): Promise<void>;
  remove(id: string): Promise<void>;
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
    const change = (update: (items: OutboxItem[]) => OutboxItem[]) => {
      const { account, generation } = get();
      const check = () => {
        if (!account || get().generation !== generation || !get().hydrated)
          throw new Error('Your sign-in or outbox changed. Your draft is kept.');
        return account;
      };
      return serialize(async () => {
        const owner = check();
        const previous = get().items;
        const items = update(previous);
        if (items === previous) return;
        try { await disk.write(owner, items); }
        catch { throw new Error('Could not save this message on your phone. Your draft is kept.'); }
        check();
        set({ items });
      });
    };
    return {
      account: null, generation: 0, hydrated: false, items: [], progress: {},
      async activate(account) {
        if (get().account === account && get().hydrated) return;
        const generation = get().generation + 1;
        set({ account, generation, hydrated: false, items: [], progress: {} });
        if (!account) return;
        await serialize(async () => {
          const items = await disk.read(account);
          if (get().generation === generation) set({ hydrated: true, items });
        });
      },
      add: item => change(items => items.some(saved => saved.id === item.id) ? items : [...items, item]),
      patch: (id, patch) => change(items => items.some(item => item.id === id)
        ? items.map(item => item.id === id ? { ...item, ...patch } : item) : items),
      async remove(id) {
        const generation = get().generation;
        await change(items => items.some(item => item.id === id) ? items.filter(item => item.id !== id) : items);
        if (get().generation === generation) get().report(id, undefined);
      },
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
