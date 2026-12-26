import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { RegisterDeviceSchema } from '@lucidity/shared';
import { accountDevices, eq, and, isNull } from '@lucidity/db';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { devicePrincipal } from '../lib/devicePrincipal.js';
import { isComputerKey } from '../lib/computerHostAuth.js';
import { accountDeviceRoster, deviceRegistrationProofs, registerDevice, renameAccountDevice, removeAccountDevice, reviewAccountDevices } from '../lib/accountDevices.js';
import { badRequestError, unauthorizedError } from '../lib/errors.js';
import { deviceConnected } from '../room/deviceSockets.js';
import { accountControlPrincipal, refreshDevicePresence } from '../room/index.js';

const router = new Hono();
router.use('*', bodyLimit({ maxSize: 4096, onError: c => c.json({ error: 'Device request is too large.' }, 413) }));
async function identity(c: Parameters<typeof getCurrentUser>[0]) {
  const user = await getCurrentUser(c), auth = devicePrincipal(c);
  if (!auth || auth.authKind === 'api-key' || (auth.authKind === 'credential' && await isComputerKey(user.id, auth.principal))) throw unauthorizedError('Use an app sign-in to manage devices.');
  return { user, auth };
}
router.put('/current', async c => {
  const { user, auth } = await identity(c);
  const parsed = RegisterDeviceSchema.safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequestError('Invalid device details.');
  const row = await registerDevice(user.id, auth, parsed.data, 'access', deviceRegistrationProofs(c));
  return c.json({ id: row.id, name: row.name });
});
router.get('/', async c => {
  const { user, auth } = await identity(c);
  const rows = await db.select().from(accountDevices).where(and(eq(accountDevices.userId, user.id), isNull(accountDevices.revokedAt)));
  return c.json(accountDeviceRoster(rows, auth.principal, deviceConnected, accountControlPrincipal(user.id)));
});
router.post('/reviewed', async c => {
  const { user, auth } = await identity(c);
  const parsed = z.object({ through: z.string().datetime() }).strict().safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) throw badRequestError('Invalid review date.');
  const through = new Date(Math.min(Date.now(), Date.parse(parsed.data.through)));
  await reviewAccountDevices(user.id, auth.principal, through);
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
