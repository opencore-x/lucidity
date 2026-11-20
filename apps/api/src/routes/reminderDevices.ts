import { Hono } from 'hono';
import { z } from 'zod';
import { reminderDevices, users, eq, and, sql } from '@lucidity/db';
import { db, withDatabaseTransaction } from '../lib/db.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { assertDeviceAllowed } from '../lib/accountDevices.js';
import { getCurrentUser } from '../lib/auth.js';

const router = new Hono();
router.put('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const enabled = process.env.REMINDER_PUSH_ENABLED === 'true';
  const verification = !enabled && process.env.REMINDER_VERIFICATION_USER_ID === user.id;
  const unavailable = () => c.json({ error: 'Server reminders are not enabled yet', code: 'REMINDERS_NOT_ENABLED' }, 503);
  if (!enabled && !verification) return unavailable();
  const parsed = z.object({ id: z.uuid(), revision: z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).default(0), pushToken: z.string().max(200).regex(/^(?:ExponentPushToken|ExpoPushToken)\[[A-Za-z0-9_-]+\]$/),
    appId: z.enum(['com.lucidity.app', 'com.lucidity.app.dev']) }).safeParse({ ...await c.req.json(), id: c.req.param('id') });
  if (!parsed.success) return c.json({ error: 'Invalid reminder device' }, 400);
  if (verification && parsed.data.appId !== 'com.lucidity.app') return unavailable();
  // A token is an installation capability; an unrelated account cannot replace an ID with its own token.
  try {
    const auth = devicePrincipal(c);
    const id = await withDatabaseTransaction(async () => {
      // Serialize a late push registration with removal of this sign-in.
      await db.execute(sql`SELECT id FROM ${users} WHERE id = ${user.id} FOR UPDATE`);
      if (auth) await assertDeviceAllowed(auth.principal);
      const result = await db.execute(sql`SELECT register_reminder_device(${parsed.data.id}::uuid, ${user.id}::uuid,
        ${parsed.data.pushToken}, ${parsed.data.appId}, ${parsed.data.revision}::bigint) AS id`);
      const id = String(result.rows[0]!.id);
      if (auth) await db.update(reminderDevices).set({ sessionPrincipal: auth.principal })
        .where(and(eq(reminderDevices.userId, user.id), eq(reminderDevices.id, id)));
      return id;
    });
    if (verification) {
      await db.update(reminderDevices).set({ disabled: true }).where(and(eq(reminderDevices.id, id), eq(reminderDevices.userId, user.id)));
      // Keep the client's local one-time reminders active while the server sender stays off.
      return unavailable();
    }
    return c.json({ id, delivery: 'server' });
  } catch (error) {
    if ((error as { cause?: { code?: string } }).cause?.code === '40001') {
      const [existing] = await db.select({ revision: reminderDevices.registrationRevision }).from(reminderDevices).where(eq(reminderDevices.pushToken, parsed.data.pushToken));
      return c.json({ error: 'Stale registration', code: 'STALE_REGISTRATION', nextRevision: (existing?.revision ?? 0) + 1 }, 409);
    }
    if ((error as { cause?: { code?: string } }).cause?.code === '42501') return c.json({ error: 'Use a new installation ID', code: 'DEVICE_ID_IN_USE' }, 409);
    throw error;
  }
});
router.delete('/:id', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid device' }, 400);
  const revision = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER).safeParse((await c.req.json().catch(() => ({}))).revision ?? 0);
  if (!revision.success) return c.json({ error: 'Invalid registration revision' }, 400);
  await db.update(reminderDevices).set({ disabled: true, registrationRevision: revision.data, updatedAt: new Date() }).where(and(eq(reminderDevices.id, c.req.param('id')), eq(reminderDevices.userId, user.id), sql`${reminderDevices.registrationRevision} <= ${revision.data}`));
  return c.body(null, 204);
});
export default router;
