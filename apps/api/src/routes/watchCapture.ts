import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getAuth } from '@hono/clerk-auth';
import { z } from 'zod';
import { and, eq, watchCaptureCredentials as credentials } from '@lucidity/db';
import { MAX_CAPTURE_BYTES, VoiceCaptureInputSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import { hashApiKey } from '../lib/apiKeyAuth.js';
import { activeNativeSession } from '../lib/nativeSession.js';
import { unauthorizedError, createError } from '../lib/errors.js';
import { computerStore } from '../room/computers.js';
import { captureBridge } from '../room/index.js';

const TOKEN = /^luc_wc_[a-f0-9]{64}$/;
const RegistrationSchema = z
  .object({
    id: z.uuid(),
    token: z.string().regex(TOKEN),
    phoneDeviceId: z.string().min(1).max(128),
  })
  .strict();
async function readJSON(c: Context): Promise<unknown> {
  try {
    return await c.req.json();
  } catch (error) {
    if (error instanceof SyntaxError) return null;
    throw error;
  }
}
function tokenHash(c: Context) {
  const value = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!TOKEN.test(value))
    throw unauthorizedError(
      'Open Lucidity on your iPhone to connect your Watch.',
    );
  return hashApiKey(value);
}
async function authorize(c: Context) {
  const [credential] = await db
    .select()
    .from(credentials)
    .where(eq(credentials.keyHash, tokenHash(c)));
  if (!credential || credential.expiresAt.getTime() <= Date.now())
    throw unauthorizedError(
      'Open Lucidity on your iPhone to reconnect your Watch.',
    );
  await activeNativeSession(c, credential.sessionId, credential.clerkUserId);
  const computer = await computerStore.get(credential.userId);
  if (computer?.id !== credential.computerId)
    throw createError(
      'COMPUTER_CHANGED',
      'Open Lucidity on your iPhone to reconnect your Watch to this computer.',
      409,
    );
  return credential;
}
export function createWatchCaptureRouter(
  deps: {
    authorize?: typeof authorize;
    bridge?: Pick<typeof captureBridge, 'request'>;
  } = {},
) {
  const authenticate = deps.authorize ?? authorize;
  const bridge = deps.bridge ?? captureBridge;
  const router = new Hono();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.use(
    '*',
    bodyLimit({
      maxSize: 4 * Math.ceil(MAX_CAPTURE_BYTES / 3) + 2048,
      onError: (c) =>
        c.json({ error: 'Record up to two minutes, under 2 MB.' }, 413),
    }),
  );
  router.put('/credential', bodyLimit({ maxSize: 2048 }), async (c) => {
    const auth = getAuth(c);
    if (
      !auth?.userId ||
      !auth.sessionId ||
      callerUsedApiKey(c) ||
      c.get('legacyClerkAuth')
    )
      throw unauthorizedError();
    const parsed = RegistrationSchema.safeParse(await readJSON(c));
    if (!parsed.success)
      return c.json({ error: 'Invalid Watch registration.' }, 400);
    const user = await getCurrentUser(c);
    const session = await activeNativeSession(c, auth.sessionId, auth.userId);
    const computer = await computerStore.get(user.id);
    if (!computer)
      throw createError(
        'COMPUTER_REQUIRED',
        'Connect a computer before enabling Watch capture.',
        409,
      );
    const expiresAt = new Date(
      Math.min(Date.now() + 7 * 24 * 60 * 60 * 1000, session.expireAt),
    );
    const keyHash = hashApiKey(parsed.data.token);
    const [inserted] = await db
      .insert(credentials)
      .values({
        id: parsed.data.id,
        userId: user.id,
        clerkUserId: auth.userId,
        sessionId: auth.sessionId,
        phoneDeviceId: parsed.data.phoneDeviceId,
        computerId: computer.id,
        keyHash,
        expiresAt,
      })
      .onConflictDoNothing()
      .returning({ id: credentials.id });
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
              eq(credentials.computerId, computer.id),
              eq(credentials.phoneDeviceId, parsed.data.phoneDeviceId),
            ),
          )
          .returning({ id: credentials.id })
      )[0];
    if (!row)
      throw createError(
        'CREDENTIAL_CONFLICT',
        'Reconnect Watch capture from your iPhone.',
        409,
      );
    return c.json({ id: row.id, expiresAt: expiresAt.getTime() });
  });
  router.delete('/credential', async (c) => {
    await db.delete(credentials).where(eq(credentials.keyHash, tokenHash(c)));
    return c.body(null, 204);
  });
  router.post('/captures', async (c) => {
    const credential = await authenticate(c);
    const parsed = VoiceCaptureInputSchema.safeParse(await readJSON(c));
    if (!parsed.success)
      return c.json(
        {
          error:
            'Send a complete M4A recording under 2 MB with its capture ID.',
        },
        400,
      );
    const receipt = await bridge.request(
      credential.userId,
      credential.computerId,
      credential.phoneDeviceId,
      {
        kind: 'voice-capture',
        credentialId: credential.id,
        ...parsed.data,
      },
    );
    if (!receipt)
      throw createError(
        'CAPTURE_UNCONFIRMED',
        'Retry the same recording to confirm delivery.',
        503,
      );
    return c.json(receipt, 202);
  });
  router.get('/captures/:id', async (c) => {
    const credential = await authenticate(c);
    const id = z.uuid().safeParse(c.req.param('id'));
    if (!id.success) return c.json({ error: 'Invalid capture ID.' }, 400);
    const receipt = await bridge.request(
      credential.userId,
      credential.computerId,
      credential.phoneDeviceId,
      {
        kind: 'voice-capture-status',
        credentialId: credential.id,
        captureId: id.data,
      },
    );
    return receipt
      ? c.json(receipt)
      : c.json(
          { error: 'This recording has not been accepted by the computer.' },
          404,
        );
  });
  return router;
}
