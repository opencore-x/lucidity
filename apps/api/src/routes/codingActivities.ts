import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { getAuth } from '@hono/clerk-auth';
import { z } from 'zod';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import { activeNativeSession } from '../lib/nativeSession.js';
import { unauthorizedError } from '../lib/errors.js';
import { computerStore } from '../room/computers.js';
import { apnsConfig } from '../liveActivities/apns.js';
import { codingActivityRelay } from '../liveActivities/service.js';
import { activityStore, capabilityHash } from '../liveActivities/store.js';

const TOKEN = /^luc_la_[a-f0-9]{64}$/;
const enrollment = z.object({ id: z.uuid(), token: z.string().regex(TOKEN), computerId: z.string().min(1).max(128),
  appId: z.enum(['com.lucidity.app', 'com.lucidity.app.dev']), environment: z.enum(['sandbox', 'production']) }).strict();
const rotation = z.object({ pushToken: z.string().regex(/^[a-f0-9]{32,512}$/), revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER) }).strict();
const router = new Hono();
router.use('*', bodyLimit({ maxSize: 2048 }));
router.get('/', async c => {
  const user = await getCurrentUser(c);
  return c.json({ available: Boolean(apnsConfig()), activity: codingActivityRelay.current(user.id) });
});
router.put('/credential', async c => {
  const auth = getAuth(c);
  if (!auth?.userId || !auth.sessionId || callerUsedApiKey(c) || c.get('legacyClerkAuth')) throw unauthorizedError();
  if (!apnsConfig()) return c.json({ error: 'Live Activities are not available on this server yet.' }, 503);
  const parsed = enrollment.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Invalid Live Activity registration.' }, 400);
  const user = await getCurrentUser(c);
  const session = await activeNativeSession(c, auth.sessionId, auth.userId);
  if ((await computerStore.get(user.id))?.id !== parsed.data.computerId)
    return c.json({ error: 'Reconnect your computer before following sessions.' }, 409);
  const { token, ...entry } = parsed.data;
  const expiresAt = new Date(Math.min(Date.now() + 8 * 3600_000, session.expireAt));
  const registered = await activityStore.register({ ...entry, userId: user.id, clerkUserId: auth.userId,
    sessionId: auth.sessionId, keyHash: capabilityHash(token), expiresAt });
  if (!registered) return c.json({ error: 'Too many active registrations. Try again later.' }, 409);
  const stored = await activityStore.find(capabilityHash(token));
  return c.json({ expiresAt: stored!.expiresAt.getTime() });
});
router.put('/token', async c => {
  const secret = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!TOKEN.test(secret)) throw unauthorizedError();
  const hash = capabilityHash(secret), row = await activityStore.find(hash);
  if (!row || row.disabled || row.expiresAt.getTime() <= Date.now()) throw unauthorizedError();
  await activeNativeSession(c, row.sessionId, row.clerkUserId);
  if ((await computerStore.get(row.userId))?.id !== row.computerId) throw unauthorizedError();
  const parsed = rotation.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Invalid activity token.' }, 400);
  await activityStore.token(hash, parsed.data.pushToken, parsed.data.revision);
  codingActivityRelay.schedule(row.userId);
  return c.body(null, 204);
});
router.delete('/credential', async c => {
  const secret = c.req.header('Authorization')?.replace(/^Bearer /, '') ?? '';
  if (!TOKEN.test(secret)) throw unauthorizedError();
  await activityStore.revoke(capabilityHash(secret));
  return c.body(null, 204);
});
export { router as codingActivitiesRouter };
