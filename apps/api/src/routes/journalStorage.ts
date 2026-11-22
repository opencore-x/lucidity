import { Hono } from 'hono';
import { z } from 'zod';
import { createHash } from 'node:crypto';
import { sql } from '@lucidity/db';
import { TaskProposalPayloadSchema } from '@lucidity/shared';
import { assertProjectAccess } from '../lib/authz.js';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';

const router = new Hono();
router.post('/publish-task', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = z
    .object({ proposalId: z.uuidv7(), task: TaskProposalPayloadSchema })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Invalid task fields.' }, 400);
  const { proposalId, task } = parsed.data;
  if (task.projectId) await assertProjectAccess(user.id, task.projectId, 'write');
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([task.title, task.projectId ?? null, task.dueDate?.toISOString() ?? null])
    )
    .digest('hex');
  try {
    const result = await db.execute(
      sql`select publish_private_journal_task(${user.id}::uuid, ${proposalId}::uuid, ${fingerprint}, ${task.title}, ${task.projectId ?? null}::uuid, ${task.dueDate?.toISOString() ?? null}::timestamp) as id`
    );
    return c.json({ id: result.rows[0]!.id });
  } catch (error) {
    const code =
      (error as { code?: string; cause?: { code?: string } }).cause?.code ??
      (error as { code?: string }).code;
    if (code === 'P0451' || code === '23505')
      return c.json(
        {
          error:
            'This suggestion has already been published with different fields. Open the existing task to review it.',
        },
        409
      );
    throw error;
  }
});
export default router;
