type Database = { close(): Promise<void> };

/** A remount must finish closing a file before another connection opens it. */
export function createTaskDatabaseLeases() {
  const closing = new Map<string, Promise<void>>();
  const active = new Map<object, { scope: string; release(): Promise<void> }>();

  function acquire<T extends Database>(scope: string, open: () => Promise<T>) {
    let released = false;
    let finish!: () => void;
    const stop = new Promise<void>((resolve) => {
      finish = resolve;
    });
    const previous = closing.get(scope) ?? Promise.resolve();
    const ready = previous.then(() => {
      if (released) throw new Error('Task database session closed.');
      return open();
    });
    const closed = previous.then(async () => {
      const database = await ready.catch(() => undefined);
      if (!database) return;
      await stop;
      await database.close();
    });
    closing.set(scope, closed);
    const key = {};
    const release = () => {
      released = true;
      finish();
      return closed;
    };
    active.set(key, { scope, release });
    void closed.then(
      () => {
        active.delete(key);
        if (closing.get(scope) === closed) closing.delete(scope);
      },
      () => {
        // Keep a failed close in the chain; opening the same file would be unsafe.
        active.delete(key);
      },
    );
    return { ready, release };
  }

  async function releaseMatching(matches: (scope: string) => boolean) {
    await Promise.all(
      [...active.values()]
        .filter(({ scope }) => matches(scope))
        .map(({ release }) => release()),
    );
    await Promise.all(
      [...closing]
        .filter(([scope]) => matches(scope))
        .map(([, pending]) => pending),
    );
  }
  return { acquire, releaseMatching };
}

export const taskDatabaseLeases = createTaskDatabaseLeases();
