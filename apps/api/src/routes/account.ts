import { Hono } from 'hono';
import { getAuth } from '@hono/clerk-auth';
import { sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { callerUsedApiKey, getCurrentUser } from '../lib/auth.js';
import { activeNativeSession } from '../lib/nativeSession.js';
import { deletionForIdentity } from '../lib/accountDeletion.js';
import { closeAccountConnections } from '../room/index.js';
import { consumeRateLimit, rateLimitRetryAfter } from '../lib/rateLimit.js';

const router = new Hono();

router.use('*', async (c, next) => {
  c.header('Cache-Control', 'no-store');
  const auth = getAuth(c);
  if (callerUsedApiKey(c) || !auth?.userId || !auth.sessionId)
    return c.json({ error: 'Sign in to manage your account.' }, 401);
  if (c.get('legacyClerkAuth'))
    return c.json(
      {
        error:
          'Update Lucidity and sign in again before deleting your account.',
      },
      403,
    );
  await next();
});

router.get('/deletion', async (c) => {
  const auth = getAuth(c)!;
  const existing = await deletionForIdentity(auth.userId!);
  if (existing)
    return c.json({ status: 'accepted', userId: existing.userId }, 202);
  const user = await getCurrentUser(c);
  return c.json({ email: user.email, userId: user.id });
});

router.post('/deletion', async (c) => {
  const auth = getAuth(c)!;
  const existing = await deletionForIdentity(auth.userId!);
  if (existing) {
    closeAccountConnections(existing.userId);
    return c.json({ status: 'accepted' }, 202);
  }
  const user = await getCurrentUser(c);
  if (!consumeRateLimit(`delete-account:${user.id}`, 5, 60_000)) {
    c.header(
      'Retry-After',
      String(rateLimitRetryAfter(`delete-account:${user.id}`)),
    );
    return c.json({ error: 'Please wait a minute before trying again.' }, 429);
  }
  const body = await c.req.json().catch(() => null);
  if (
    typeof body?.confirmation !== 'string' ||
    body.confirmation !== user.email
  )
    return c.json(
      { error: 'Type the account email exactly to confirm deletion.' },
      400,
    );
  await activeNativeSession(c, auth.sessionId!, auth.userId!);
  if (!auth.has({ reverification: 'strict' })) {
    return c.json(
      {
        error: 'Verify your sign-in before deleting your account.',
        code: 'REVERIFICATION_REQUIRED',
      },
      403,
    );
  }
  // Do not accept a migrated account unless both identities can be removed.
  if (user.legacyClerkId && !process.env.CLERK_LEGACY_SECRET_KEY)
    return c.json(
      {
        error:
          'Account deletion is temporarily unavailable. Please try again later.',
      },
      503,
    );
  try {
    await db.execute(
      sql`SELECT delete_lucidity_account(${user.id}::uuid, ${body.confirmation}::text)`,
    );
  } catch (error) {
    const cause =
      (error as { cause?: { code?: string; message?: string } }).cause ??
      (error as { code?: string; message?: string });
    if (cause.code === 'P0442') return c.json({ error: cause.message }, 409);
    console.error('[account-deletion] Local deletion did not commit', user.id);
    return c.json(
      { error: 'Your account could not be deleted. Please try again.' },
      503,
    );
  }
  closeAccountConnections(user.id);
  return c.json({ status: 'accepted' }, 202);
});

export default router;
