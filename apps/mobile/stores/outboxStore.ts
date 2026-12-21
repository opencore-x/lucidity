import { create } from 'zustand';
import * as FileSystem from 'expo-file-system/legacy';
import { fileOutbox, storedOutbox, type OutboxState } from '@/lib/outboxStorage';

const pathFor = (account: string) =>
  `${FileSystem.documentDirectory}computer-outbox-${encodeURIComponent(account)}.json`;

export const useOutboxStore = create<OutboxState>(storedOutbox(fileOutbox(pathFor, {
  exists: async path => (await FileSystem.getInfoAsync(path)).exists,
  read: path => FileSystem.readAsStringAsync(path),
  write: (path, contents) => FileSystem.writeAsStringAsync(path, contents),
  move: (from, to) => FileSystem.moveAsync({ from, to }),
  remove: path => FileSystem.deleteAsync(path, { idempotent: true }),
})));

export const isSaved = (requestId: string | undefined) =>
  !!requestId && useOutboxStore.getState().items.some((item) => item.id === requestId);
