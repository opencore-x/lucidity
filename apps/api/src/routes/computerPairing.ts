import type { Context } from 'hono';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getAuth } from '@hono/clerk-auth';
import { z } from 'zod';
import { and, eq, computerCredentials } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import {
  badRequestError,
  unauthorizedError,
  createError,
} from '../lib/errors.js';
import {
  beginPairing,
  inspectPairing,
  approvePairing,
  rejectPairing,
  pollPairing,
  cancelPairing,
} from '../lib/computerPairing.js';
import { disconnectCredential } from '../room/credentialSockets.js';
import { hashApiKey } from '../lib/apiKeyAuth.js';

async function human(c: Context) {
  if (
    !getAuth(c)?.userId ||
    c.req.header('Authorization')?.startsWith('Bearer luc_')
  )
    throw unauthorizedError();
  return getCurrentUser(c);
}
export const computerPairingCodeSchema = z.string().regex(/^[A-F0-9]{24}$/);
export const computerSetupIdSchema = z.string().min(1).max(128).regex(/^[A-Za-z0-9._-]+$/);
const codeSchema = z.object({ code: computerPairingCodeSchema });
const hash = z.string().regex(/^[a-f0-9]{64}$/);
export async function readComputerRequest<T>(c: Context, schema: z.ZodType<T>): Promise<T> {
  if (!c.req.header('Content-Type')?.startsWith('application/json'))
    throw badRequestError('Expected JSON.');
  const result = schema.safeParse(
    await c.req.json().catch((error: unknown) => {
      if (error instanceof SyntaxError) return null;
      // Let body-limit recognize its stream error and produce the same 413 as
      // a request with Content-Length. Malformed JSON alone is a 400.
      throw error;
    }),
  );
  if (!result.success) throw badRequestError('Invalid connection request.');
  return result.data;
}

export function createComputerPairingRouter(
  authenticate: (c: Context) => Promise<{ id: string }> = human,
) {
  const router = new Hono();
  // The relay currently runs as one API instance. A bounded global bucket avoids
  // trusting forwarded IP headers or retaining unbounded attacker-controlled keys.
  let allowance = 30,
    updated = Date.now();
  router.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  router.use(
    '*',
    bodyLimit({
      maxSize: 2048,
      // The app's error handler intentionally hides unknown exceptions. Return
      // JSON directly so Hono's default HTTPException does not become a 500.
      onError: (c) =>
        c.json(
          {
            error: 'Connection request is too large.',
            code: 'PAYLOAD_TOO_LARGE',
          },
          413,
        ),
    }),
  );
  router.post('/begin', async (c) => {
    const now = Date.now();
    allowance = Math.min(30, allowance + (now - updated) / 2000);
    updated = now;
    if (allowance < 1)
      throw createError(
        'SETUP_BUSY',
        'Setup is busy. Please try again shortly.',
        429,
      );
    allowance--;
    const input = await readComputerRequest(
      c,
      z.object({
        name: z.string().trim().min(1).max(120),
        secretHash: hash,
        keyHash: hash,
        desktop: z.literal(true).optional(),
        setup: z.object({ computerId: computerSetupIdSchema, accountId: z.uuid() }).strict().optional(),
      }).refine(input => !(input.desktop && input.setup)),
    );
    return c.json(await beginPairing(input), 201);
  });
  router.post('/poll', async (c) => {
    const input = await readComputerRequest(
      c,
      z.object({
        id: z.string().uuid(),
        secret: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    );
    return c.json(await pollPairing(input.id, input.secret));
  });
  router.post('/cancel', async (c) => {
    const input = await readComputerRequest(
      c,
      z.object({
        id: z.string().uuid(),
        secret: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    );
    await cancelPairing(input.id, input.secret);
    return c.json({ ok: true });
  });
  // A desktop can revoke its own credential without retaining a browser session.
  // Pairing requests expire and are pruned, so their cancellation proof is not
  // sufficient for sign-out months later. Never accept a target credential ID.
  router.post('/disconnect', async (c) => {
    const key = c.req.header('Authorization')?.match(/^Bearer (luc_pc_[A-Za-z0-9_-]{32,128})$/)?.[1];
    if (!key) throw unauthorizedError();
    const hash = hashApiKey(key);
    const removed = await db.delete(computerCredentials)
      .where(eq(computerCredentials.keyHash, hash))
      .returning({ hash: computerCredentials.keyHash });
    for (const row of removed) disconnectCredential(row.hash);
    return c.body(null, 204);
  });
  router.post('/inspect', async (c) => {
    await authenticate(c);
    return c.json(await inspectPairing((await readComputerRequest(c, codeSchema)).code));
  });
  router.post('/approve', async (c) => {
    const user = await authenticate(c);
    await approvePairing((await readComputerRequest(c, codeSchema)).code, user.id);
    return c.json({ ok: true });
  });
  router.post('/deny', async (c) => {
    await authenticate(c);
    await rejectPairing((await readComputerRequest(c, codeSchema)).code);
    return c.json({ ok: true });
  });
  router.get('/', async (c) => {
    const user = await authenticate(c);
    return c.json(
      await db
        .select({
          id: computerCredentials.id,
          name: computerCredentials.name,
          createdAt: computerCredentials.createdAt,
          lastUsedAt: computerCredentials.lastUsedAt,
        })
        .from(computerCredentials)
        .where(eq(computerCredentials.userId, user.id)),
    );
  });
  router.delete('/:id', async (c) => {
    const user = await authenticate(c);
    const id = z.string().uuid().safeParse(c.req.param('id'));
    if (!id.success) throw badRequestError('Invalid computer.');
    const rows = await db
      .delete(computerCredentials)
      .where(
        and(
          eq(computerCredentials.id, id.data),
          eq(computerCredentials.userId, user.id),
        ),
      )
      .returning({ hash: computerCredentials.keyHash });
    for (const row of rows) disconnectCredential(row.hash);
    return c.body(null, 204);
  });
  return router;
}
