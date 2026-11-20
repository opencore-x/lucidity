import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RegisterDeviceSchema } from '@lucidity/shared';
import { accountDevices, eq, and, isNull, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { registerDevice, renameAccountDevice, removeAccountDevice } from '../lib/accountDevices.js';
import { badRequestError, unauthorizedError } from '../lib/errors.js';
import { deviceConnected } from '../room/deviceSockets.js';
import { accountControlState, refreshDevicePresence } from '../room/index.js';

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 4096, onError: c => c.json({ error: 'Device request is too large.' }, 413) }));
async function identity(c: Parameters<typeof getCurrentUser>[0]) {
  const user = await getCurrentUser(c), auth = devicePrincipal(c);
  if (!auth || auth.authKind === 'api-key') throw unauthorizedError('Use an app sign-in to manage devices.');
  return { user, auth };
}
router.put('/current', async c => {
  const { user, auth } = await identity(c);
  const parsed = RegisterDeviceSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequestError('Invalid device details.');
  const row = await registerDevice(user.id, auth, parsed.data);
  return c.json({ id: row.id, name: row.name });
});
router.get('/', async c => {
  const { user, auth } = await identity(c);
  const rows = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, user.id), isNull(accountDevices.revokedAt)));
  const current = rows.find(row => row.principal === auth.principal);
  const control = accountControlState(user.id);
  return c.json({ devices: rows.map(row => ({ id: row.id, installationId: row.installationId, name: row.name, kind: row.kind, role: row.role,
    appVersion: row.appVersion, createdAt: row.createdAt.toISOString(), lastSeenAt: row.lastSeenAt.toISOString(),
    sharedCredential: row.authKind === 'api-key', current: row.principal === auth.principal, connected: deviceConnected(row.principal),
    inControl: deviceConnected(row.principal) && control === row.installationId && row.role === 'access',
  })), newDevices: current ? rows.filter(row => row.id !== current.id && row.createdAt > current.reviewedAt).map(row => row.id) : [] });
});
router.post('/reviewed', async c => {
  const { user, auth } = await identity(c);
  const parsed = z.object({ through: z.string().datetime() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequestError('Invalid review date.');
  const through = new Date(Math.min(Date.now(), Date.parse(parsed.data.through)));
  await db.update(accountDevices).set({ reviewedAt: sql`greatest(${accountDevices.reviewedAt}, ${through.toISOString()}::timestamptz)` }).where(and(eq(accountDevices.userId, user.id), eq(accountDevices.principal, auth.principal)));
  return c.body(null, 204);
});
router.patch('/:id', async c => {
  const { user } = await identity(c);
  const id = z.string().uuid().safeParse(c.req.param('id'));
  const parsed = z.object({ name: z.string().trim().min(1).max(120) }).strict().safeParse(await c.req.json().catch(() => null));
  if (!id.success || !parsed.success) throw badRequestError('Enter a device name between 1 and 120 characters.');
  await renameAccountDevice(user.id, id.data, parsed.data.name);
  await refreshDevicePresence(user.id);
  return c.body(null, 204);
});
router.delete('/:id', async c => {
  const { user } = await identity(c);
  const id = z.string().uuid().safeParse(c.req.param('id'));
  if (!id.success) throw badRequestError('Invalid device.');
  await removeAccountDevice(user.id, id.data);
  await refreshDevicePresence(user.id);
  return c.body(null, 204);
});
export default router;
