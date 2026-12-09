import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import type { OutboxItem } from '@/lib/outbox';

interface OutboxState {
  account: string | null;
  hydrated: boolean;
  items: OutboxItem[];
  /** Upload progress by message id. Not saved. */
  progress: Record<string, string>;
  activate: (account: string) => Promise<void>;
  add: (item: OutboxItem) => void;
  patch: (id: string, patch: Partial<OutboxItem>) => void;
  remove: (id: string) => void;
  report: (id: string, text: string | undefined) => void;
}

let writes = Promise.resolve();
const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-outbox-${encodeURIComponent(account)}.json`;

export const useOutboxStore = create<OutboxState>((set, get) => {
  const save = () => {
    const { account, hydrated, items } = get();
    if (!account || !hydrated) return;
    const path = pathFor(account);
    writes = writes
      .then(async () => {
        await FileSystem.writeAsStringAsync(path + '.tmp', JSON.stringify(items));
        await FileSystem.moveAsync({ from: path + '.tmp', to: path });
      })
      .catch((error) => console.warn('Could not save queued messages', error));
  };
  const change = (items: OutboxItem[]) => {
    set({ items });
    save();
  };
  return {
    account: null,
    hydrated: false,
    items: [],
    progress: {},
    async activate(account) {
      if (get().account === account) return;
      set({ account, hydrated: false, items: [], progress: {} });
      await writes;
      let saved: OutboxItem[] = [];
      for (const path of [pathFor(account), pathFor(account) + '.tmp']) {
        try {
          const data = JSON.parse(await FileSystem.readAsStringAsync(path));
          if (Array.isArray(data)) {
            saved = data;
            break;
          }
        } catch {
          /* try the recovery file */
        }
      }
      if (get().account !== account) return;
      // Messages queued while the disk read was running follow the saved ones.
      const added = get().items;
      set({
        items: [...saved.filter((item) => !added.some((other) => other.id === item.id)), ...added],
        hydrated: true,
      });
      if (added.length) save();
    },
    add: (item) => change([...get().items, item]),
    patch(id, patch) {
      if (get().items.some((item) => item.id === id))
        change(get().items.map((item) => (item.id === id ? { ...item, ...patch } : item)));
    },
    remove(id) {
      if (!get().items.some((item) => item.id === id)) return;
      get().report(id, undefined);
      change(get().items.filter((item) => item.id !== id));
    },
    report(id, text) {
      const progress = { ...get().progress };
      if (text) progress[id] = text;
      else delete progress[id];
      set({ progress });
    },
  };
});

export const isSaved = (requestId: string | undefined) =>
  !!requestId && useOutboxStore.getState().items.some((item) => item.id === requestId);
