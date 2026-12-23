// There is one live relay. Database row locks separately serialize durable writes.
const changing = new Set<string>();
const generations = new Map<string, number>();
const observers = new Map<string, Set<() => void>>();

export const computerSetupChanging = (userId: string) => changing.has(userId);
export const computerSetupEpoch = (userId: string) => generations.get(userId) ?? 0;

export function observeComputerSetup(userId: string, listener: () => void) {
  const listeners = observers.get(userId) ?? new Set<() => void>();
  observers.set(userId, listeners);
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
    if (!listeners.size && observers.get(userId) === listeners) observers.delete(userId);
  };
}

function notify(userId: string) {
  for (const listener of observers.get(userId) ?? []) {
    try { listener(); } catch { /* An observer must not interrupt pairing. */ }
  }
}

export function reserveComputerSetup(userId: string) {
  if (changing.has(userId)) return;
  changing.add(userId);
  notify(userId);
  return (committed: boolean) => {
    if (committed) generations.set(userId, computerSetupEpoch(userId) + 1);
    changing.delete(userId);
    notify(userId);
  };
}
