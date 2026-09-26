import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getAuth } from '@hono/clerk-auth';
import { z } from 'zod';
import { CaptureContextSchema } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import {
  quickCaptureCredentials as credentials,
  quickCaptureReceipts as receipts,
  eq,
  and,
  sql,
} from '@lucidity/db';
import { db } from '../lib/db.js';
import { withTaskActor } from '../lib/taskActivity.js';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import { hashApiKey } from '../lib/apiKeyAuth.js';
import { createError, unauthorizedError } from '../lib/errors.js';

const TOKEN = /^luc_qc_[a-f0-9]{64}$/;
const CredentialSchema = z
  .object({ id: z.uuid(), token: z.string().regex(TOKEN) })
  .strict();
const CaptureSchema = z
  .object({ operationId: z.uuid(), title: z.string().trim().min(1).max(500), captureContext: CaptureContextSchema.optional() })
  .strict();
const MAX_CREDENTIAL_AGE = 30 * 24 * 60 * 60 * 1000;

// A capability never outlives the actual sign-in, including remote revocation.
async function activeSession(c: Context, sessionId: string, userId: string) {
  let session;
  let timer: ReturnType<typeof setTimeout> | undefined;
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
  ) {
    throw unauthorizedError('Open Lucidity and sign in again.');
  }
  return session;
}

function capability(c: Context) {
  const token = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!TOKEN.test(token))
    throw unauthorizedError('Open Lucidity and sign in to enable Add Task.');
  return hashApiKey(token);
}

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 4096 }));

// Native code generates and stores the secret before registering it. Retrying
// this request renews the same credential and never rotates a user's API key.
router.put('/credential', async (c) => {
  const auth = getAuth(c);
  if (
    !auth?.userId ||
    !auth.sessionId ||
    callerUsedApiKey(c) ||
    c.get('legacyClerkAuth')
  ) {
    throw unauthorizedError('Sign in with the latest version of Lucidity.');
  }
  const parsed = CredentialSchema.safeParse(
    await c.req.json().catch(() => null),
  );
  if (!parsed.success)
    return c.json({ error: 'Invalid shortcut registration.' }, 400);
  const user = await getCurrentUser(c);
  const session = await activeSession(c, auth.sessionId, auth.userId);
  const expiresAt = new Date(
    Math.min(Date.now() + MAX_CREDENTIAL_AGE, session.expireAt),
  );
  const keyHash = hashApiKey(parsed.data.token);
  const [inserted] = await db
    .insert(credentials)
    .values({
      id: parsed.data.id,
      userId: user.id,
      clerkUserId: auth.userId,
      sessionId: auth.sessionId,
      keyHash,
      expiresAt,
    })
    .onConflictDoNothing()
    .returning({ id: credentials.id });
  // Both the ID and secret are unique. Renew only the same account/device;
  // conflicting IDs or secrets must never claim or overwrite another row.
  const row =
    inserted ??
    (
      await db
        .update(credentials)
        .set({ expiresAt })
        .where(
          and(
            eq(credentials.id, parsed.data.id),
            eq(credentials.userId, user.id),
            eq(credentials.sessionId, auth.sessionId),
            eq(credentials.keyHash, keyHash),
          ),
        )
        .returning({ id: credentials.id })
    )[0];
  if (!row)
    throw createError(
      'CREDENTIAL_CONFLICT',
      'Open Lucidity to reconnect Add Task.',
      409,
    );
  c.header('Cache-Control', 'no-store');
  return c.json({ id: row.id, expiresAt: expiresAt.getTime() });
});

// The capability can revoke only itself, even after its Clerk session expires.
router.delete('/credential', async (c) => {
  await db.delete(credentials).where(eq(credentials.keyHash, capability(c)));
  return c.body(null, 204);
});

router.post('/tasks', async (c) => {
  c.header('X-Lucidity-Capture-Context', '1');
  const [credential] = await db
    .select()
    .from(credentials)
    .where(eq(credentials.keyHash, capability(c)));
  if (!credential || credential.expiresAt.getTime() <= Date.now()) {
    throw unauthorizedError('Open Lucidity and sign in to enable Add Task.');
  }
  const parsed = CaptureSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json({ error: 'Enter a task between 1 and 500 characters.' }, 400);
  await activeSession(c, credential.sessionId, credential.clerkUserId);
  const { operationId, title, captureContext } = parsed.data;
  const requestHash = hashApiKey(JSON.stringify({ title, ...(captureContext ? { captureContext } : {}) }));
  const taskId = uuidv7();

  // One SQL statement works atomically on both Neon HTTP and local PostgreSQL.
  // Only the winner of the receipt insert creates a task. The receipt survives
  // task deletion and returns the original ID on retries, including races.
  await withTaskActor({ userId: credential.userId, kind: 'human' }, (database) => database.execute(sql`
    WITH claim AS (
      INSERT INTO quick_capture_receipts (user_id, operation_id, request_hash, task_id)
      VALUES (${credential.userId}::uuid, ${operationId}::uuid, ${requestHash}, ${taskId}::uuid)
      ON CONFLICT (user_id, operation_id) DO NOTHING
      RETURNING task_id, user_id
    )
    INSERT INTO tasks (id, user_id, title, capture_context)
    SELECT task_id, user_id, ${title}, ${captureContext ? JSON.stringify(captureContext) : null}::jsonb FROM claim
  `));
  const [receipt] = await db
    .select()
    .from(receipts)
    .where(
      and(
        eq(receipts.userId, credential.userId),
        eq(receipts.operationId, operationId),
      ),
    );
  if (!receipt)
    throw createError(
      'CAPTURE_UNAVAILABLE',
      'Could not confirm the task. Please try again.',
      503,
    );
  if (receipt.requestHash !== requestHash)
    throw createError(
      'CAPTURE_CONFLICT',
      'This capture was already used for a different task.',
      409,
    );
  return c.json({ id: receipt.taskId }, 200);
});

export default router;
