import * as FileSystem from 'expo-file-system/legacy';
import { ROOM_API_URL } from '@/stores/envStore';
import { accountChatCache } from './chatCache';

export function nativeChatCache<T>(accountId: string, name: 'lucid-sessions' | 'lucid-fleet' | 'lucid-flight-recorder', decode: (value: unknown) => T | null) {
  return accountChatCache({
    exists: async (path) => (await FileSystem.getInfoAsync(path)).exists,
    read: FileSystem.readAsStringAsync,
    write: FileSystem.writeAsStringAsync,
    move: (from, to) => FileSystem.moveAsync({ from, to }),
  }, { directory: FileSystem.documentDirectory ?? '', accountId: FileSystem.documentDirectory ? accountId : '', relayUrl: ROOM_API_URL, name, decode });
}
