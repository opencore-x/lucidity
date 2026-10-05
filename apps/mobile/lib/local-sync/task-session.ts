import { z } from 'zod';
import { captureSessionFetch } from '../auth/requestSession';
import { withRequestTimeout } from '../request-timeout';
import { taskConnector } from './task-connector';

const Credentials = z.object({
  userId: z.uuid(),
  endpoint: z.url(),
  token: z.string().min(1),
  expiresAt: z.iso.datetime(),
});

/** Capture authentication once; this sender never follows a later sign-in. */
export function createTaskSyncSession(apiUrl: string, userId: string) {
  const sessionFetch = captureSessionFetch();
  const controller = new AbortController();
  const assertActive = () => {
    if (controller.signal.aborted) throw new Error('Task sync session closed.');
  };
  const fetch = (path: string, request: RequestInit) => {
    assertActive();
    return sessionFetch(`${apiUrl.replace(/\/$/, '')}${path}`, request);
  };
  const connector = taskConnector({
    fetch,
    assertActive,
    signal: controller.signal,
    credentials: () =>
      withRequestTimeout(controller.signal, async (signal) => {
        const response = await fetch('/api/sync/credentials', {
          method: 'POST',
          signal,
        });
        if (!response.ok)
          throw new Error(
            `Task sync authentication paused (${response.status}).`,
          );
        const credentials = Credentials.parse(await response.json());
        if (credentials.userId !== userId)
          throw new Error('Task sync credentials belong to another account.');
        return {
          endpoint: credentials.endpoint,
          token: credentials.token,
          expiresAt: new Date(credentials.expiresAt),
        };
      }),
  });
  return { connector, close: () => controller.abort() };
}
