import { Hono } from 'hono';
import { z } from 'zod';
import { lucidFollowups, eq, desc } from '@lucidity/db';
import { SaveLucidFollowupSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { commentMutation } from '../lib/commentMentions.js';
import { contextHash } from '../lib/lucidInvocations.js';
import {
  ownedFollowup,
  readFollowup,
  saveFollowup,
  checkFollowupCommand,
} from '../lib/lucidFollowups.js';

const router = new Hono();
router.use('*', async (c, next) =>
  c.req.method === 'GET' ? next() : commentMutation(c, next),
);
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  const rows = await db
    .select()
    .from(lucidFollowups)
    .where(eq(lucidFollowups.userId, user.id))
    .orderBy(desc(lucidFollowups.id))
    .limit(100);
  return c.json(
    await Promise.all(
      rows.map(async (row) => (await readFollowup(row, false)).followup),
    ),
  );
});
router.get('/:id', async (c) => {
  const user = await getCurrentUser(c);
  if (!z.uuid().safeParse(c.req.param('id')).success)
    return c.json({ error: 'Invalid follow-up ID' }, 400);
  return c.json(
    await readFollowup(await ownedFollowup(c.req.param('id'), user.id)),
  );
});
router.put('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = SaveLucidFollowupSchema.safeParse(await c.req.json());
  if (!parsed.success || !z.uuid().safeParse(c.req.param('id')).success)
    return c.json({ error: 'Invalid follow-up' }, 400);
  const row = await ownedFollowup(c.req.param('id'), user.id);
  return c.json(await readFollowup(await saveFollowup(row, parsed.data)));
});
const Action = z
  .object({
    commandId: z.uuid(),
    revision: z.number().int().nonnegative(),
    action: z.enum(['cancel', 'resolve']),
  })
  .strict();
router.post('/:id', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = Action.safeParse(await c.req.json());
  if (!parsed.success || !z.uuid().safeParse(c.req.param('id')).success)
    return c.json({ error: 'Invalid follow-up action' }, 400);
  const row = await ownedFollowup(c.req.param('id'), user.id);
  if (checkFollowupCommand(row, parsed.data))
    return c.json(await readFollowup(row));
  const [saved] = await db
    .update(lucidFollowups)
    .set({
      state: parsed.data.action === 'cancel' ? 'cancelled' : 'resolved',
      detail:
        parsed.data.action === 'cancel'
          ? 'Cancelled by you.'
          : 'Marked resolved by you.',
      revision: row.revision + 1,
      lastCommandId: parsed.data.commandId,
      lastCommandHash: contextHash(parsed.data),
      updatedAt: new Date(),
    })
    .where(eq(lucidFollowups.id, row.id))
    .returning();
  return c.json(await readFollowup(saved!));
});
export default router;
