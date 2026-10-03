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
  const ownerFile = `${options.directory}lucid-chat-owner.json`;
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
      if (saved !== null) return saved;
      // Pre-migration files have no account metadata. Bind that legacy cache once,
      // to the first signed-in identity after upgrade, before returning any of it.
      const ownsLegacy = await serial(ownerFile, async () => {
        for (const candidate of [ownerFile, ownerFile + '.tmp']) {
          if (!await storage.exists(candidate)) continue;
          try { return JSON.parse(await storage.read(candidate)).scope === scope; } catch { return false; }
        }
        if (accountWritesBlocked(scope)) return false;
        await write(ownerFile, JSON.stringify({ scope }));
        return !accountWritesBlocked(scope);
      }).catch(() => false);
      if (!ownsLegacy) return null;
      return read(`${options.directory}${options.name}.json`);
    },
    save(value: T): Promise<void> {
      if (!options.accountId || accountWritesBlocked(scope)) return Promise.resolve();
      const snapshot = JSON.stringify(value);
      return serial(file, () => write(file, snapshot)).catch(() => {});
    },
  };
}
