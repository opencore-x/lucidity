import { perf } from './perfMeter';
import { accountWritesBlocked } from './auth/account-deletion';

export interface ChatCacheStorage {
  exists(path: string): Promise<boolean>;
  read(path: string): Promise<string>;
  write(path: string, value: string): Promise<void>;
  move(from: string, to: string): Promise<void>;
}
const pending = new Map<string, Promise<unknown>>();
function serial<T>(path: string, action: () => Promise<T>): Promise<T> {
  const result = (pending.get(path) ?? Promise.resolve()).catch(() => {}).then(action);
  pending.set(path, result);
  void result.finally(() => { if (pending.get(path) === result) pending.delete(path); }).catch(() => {});
  return result;
}
export async function flushChatWrites(): Promise<void> {
  await Promise.allSettled([...pending.values()]);
}

/** Every operation captures its identity; a delayed save cannot follow a new sign-in. */
export function accountChatCache<T>(storage: ChatCacheStorage, options: {
  directory: string;
  accountId: string;
  relayUrl: string;
  name: 'lucid-sessions' | 'lucid-fleet' | 'lucid-flight-recorder';
  decode: (value: unknown) => T | null;
}) {
  const scope = JSON.stringify([options.accountId, options.relayUrl]);
  const file = `${options.directory}${options.name}-${encodeURIComponent(scope)}.json`;
  const write = async (path: string, value: string) => {
    if (accountWritesBlocked(scope)) return;
    await storage.write(path + '.tmp', value);
    if (accountWritesBlocked(scope)) return;
    await storage.move(path + '.tmp', path);
  };
  const read = async (path: string): Promise<T | null> => {
    for (const candidate of [path, path + '.tmp']) {
      try {
        const data = options.decode(JSON.parse(await storage.read(candidate)));
        if (data !== null) return data;
      } catch { /* Missing or interrupted cache write. */ }
    }
    return null;
  };
  return {
    async load(): Promise<T | null> {
      if (!options.accountId || accountWritesBlocked(scope)) return null;
      const saved = await read(file);
      // Legacy files have no verified owner. Even lucid-chat-owner.json was
      // assigned to whoever signed in first, so it cannot establish ownership.
      // Leave those files untouched for deliberate recovery, but never hydrate
      // an account from them (including legacy .tmp recovery files).
      return accountWritesBlocked(scope) ? null : saved;
    },
    save(value: T): Promise<void> {
      if (!options.accountId || accountWritesBlocked(scope)) return Promise.resolve();
      // Keyed by file: the chat history, the worktree lanes and the flight recorder all save here.
      const snapshot = perf.time(`save.serialize.${options.name}`, () => JSON.stringify(value));
      perf.set(`save.bytes.${options.name}`, snapshot.length);
      return serial(file, () => write(file, snapshot)).catch(() => {});
    },
  };
}
