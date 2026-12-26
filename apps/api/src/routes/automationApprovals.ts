import { Hono, type Context } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { and, computerCredentials, eq } from '@lucidity/db';
import { devicePrincipal, type DevicePrincipal } from '../lib/devicePrincipal.js';
import { badRequestError, forbiddenError } from '../lib/errors.js';

/**
 * A person's approval of what one automation may run on their computer. The computer collects it
 * from here, so nothing sent through a chat or the room can stand in for it.
 */
const Grant = z.object({ jobId: z.string().min(1).max(120), hash: z.string().regex(/^[a-f0-9]{64}$/) });
const TTL_MS = 10 * 60_000;
const MAX_PER_USER = 20;

export interface ApprovalCaller {
  userId: string;
  auth: DevicePrincipal | undefined;
}
export interface ApprovalDeps {
  caller(c: Context): Promise<ApprovalCaller>;
  /** True for the credential a signed-in desktop app holds, never for a computer's own. */
  isAppCredential(userId: string, keyHash: string): Promise<boolean>;
  now?: () => number;
}

// Loaded on first use, so the rules above them can be tested without a database.
const defaults: ApprovalDeps = {
  async caller(c) {
    const { getCurrentUser } = await import('../lib/auth.js');
    const user = await getCurrentUser(c);
    return { userId: user.id, auth: devicePrincipal(c) };
  },
  async isAppCredential(userId, keyHash) {
    const { db } = await import('../lib/db.js');
    const [key] = await db.select({ desktop: computerCredentials.desktop }).from(computerCredentials)
      .where(and(eq(computerCredentials.userId, userId), eq(computerCredentials.keyHash, keyHash)));
    return !!key?.desktop;
  },
};

export function createAutomationApprovalRouter(deps: ApprovalDeps = defaults) {
  const router = new Hono();
  // Short-lived and single-use, on the same single instance that runs the relay.
  const grants = new Map<string, Map<string, number>>();
  const now = deps.now ?? Date.now;
  const pending = (userId: string) => {
    const mine = grants.get(userId) ?? new Map<string, number>();
    for (const [key, expires] of mine) if (expires <= now()) mine.delete(key);
    return mine;
  };
  const read = async (c: Context) => {
    const body = Grant.safeParse(await c.req.json().catch(() => null));
    if (!body.success) throw badRequestError('Invalid approval');
    return JSON.stringify([body.data.jobId, body.data.hash]);
  };
  router.use('*', bodyLimit({ maxSize: 2048 }));
  router.post('/', async (c) => {
    const { userId, auth } = await deps.caller(c);
    const person = auth?.authKind === 'clerk' ||
      (auth?.authKind === 'credential' && await deps.isAppCredential(userId, auth.principal));
    if (!person) throw forbiddenError('Approve this in the Lucidity app.');
    const key = await read(c);
    const mine = pending(userId);
    mine.delete(key);
    while (mine.size >= MAX_PER_USER) mine.delete(mine.keys().next().value!);
    grants.set(userId, mine.set(key, now() + TTL_MS));
    return c.json({ ok: true });
  });
  router.post('/consume', async (c) => {
    const { userId } = await deps.caller(c);
    const key = await read(c);
    return c.json({ approved: pending(userId).delete(key) });
  });
  return router;
}
