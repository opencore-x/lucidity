import type { ServerType } from '@hono/node-server';

/** Stop upgrades/HTTP acceptance immediately, close upgraded sockets explicitly,
 * and bound shutdown even when an upstream request or peer never finishes. */
export async function shutdownServer(options: {
  server: ServerType;
  stopWorker: () => Promise<void>;
  closeSockets: (force: boolean) => void;
  timeoutMs?: number;
}): Promise<void> {
  const { server, stopWorker, closeSockets, timeoutMs = 5000 } = options;
  let deadline: ReturnType<typeof setTimeout>;
  const expired = new Promise<void>(resolve => {
    deadline = setTimeout(() => {
      closeSockets(true);
      if ('closeAllConnections' in server) server.closeAllConnections();
      resolve();
    }, timeoutMs);
  });
  const closed = new Promise<void>(resolve => { server.close(() => resolve()); });
  closeSockets(false);
  try {
    await Promise.race([Promise.allSettled([closed, Promise.resolve().then(stopWorker)]), expired]);
  } finally { clearTimeout(deadline!); }
}
