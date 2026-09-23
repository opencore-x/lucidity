import type { Context } from 'hono';
import { unauthorizedError, createError } from './errors.js';

/** Native capabilities never outlive their issuing Clerk session. */
export async function activeNativeSession(
  c: Context,
  sessionId: string,
  userId: string,
) {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let session;
  try {
    session = await Promise.race([
      c.get('clerk').sessions.getSession(sessionId),
      new Promise<never>((_, reject) => {
        timer = setTimeout(
          () => reject(new Error('Session check timed out')),
          6000,
        );
      }),
    ]);
  } catch (error) {
    if ((error as { status?: number }).status === 404)
      throw unauthorizedError('Open Lucidity and sign in again.');
    throw createError(
      'AUTH_UNAVAILABLE',
      'Could not check your sign-in. Please try again.',
      503,
    );
  } finally {
    clearTimeout(timer);
  }
  if (
    session.userId !== userId ||
    session.status !== 'active' ||
    session.expireAt <= Date.now()
  )
    throw unauthorizedError('Open Lucidity and sign in again.');
  return session;
}
