import { Hono } from 'hono';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { createHash } from 'node:crypto';
import { journalStorageState, eq, and, sql } from '@lucidity/db';
import { TaskProposalPayloadSchema } from '@lucidity/shared';
import { assertProjectAccess } from '../lib/authz.js';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import {
  journalStorage,
  journalStorageInstalled,
  JournalExportEntity,
  exportJournalPage,
  journalExportManifest,
} from '../lib/journal-storage.js';

const router = new Hono();
router.post('/publish-task', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = z
    .object({ proposalId: z.uuidv7(), task: TaskProposalPayloadSchema })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success) return c.json({ error: 'Invalid task fields.' }, 400);
  const { proposalId, task } = parsed.data;
  if ((await journalStorage(user.id)).mode !== 'private')
    return c.json({ error: 'Finish Journal migration first.' }, 409);
  if (task.projectId)
    await assertProjectAccess(user.id, task.projectId, 'write');
  const fingerprint = createHash('sha256')
    .update(
      JSON.stringify([
        task.title,
        task.projectId ?? null,
        task.dueDate?.toISOString() ?? null,
      ]),
    )
    .digest('hex');
  try {
    const result = await db.execute(
      sql`select publish_private_journal_task(${user.id}::uuid, ${proposalId}::uuid, ${fingerprint}, ${task.title}, ${task.projectId ?? null}::uuid, ${task.dueDate?.toISOString() ?? null}::timestamp) as id`,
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
        409,
      );
    throw error;
  }
});
router.get('/', async (c) => {
  const user = await getCurrentUser(c);
  c.header('Cache-Control', 'no-store');
  return c.json({
    userId: user.id,
    canMigrate:
      (await journalStorageInstalled()) &&
      process.env.PRIVATE_JOURNAL_MIGRATION_ENABLED === '1',
    ...(await journalStorage(user.id)),
  });
});
router.post('/begin', async (c) => {
  const user = await getCurrentUser(c);
  if (
    !(await journalStorageInstalled()) ||
    ((await journalStorage(user.id)).mode === 'server' &&
      process.env.PRIVATE_JOURNAL_MIGRATION_ENABLED !== '1')
  )
    return c.json(
      {
        error:
          'Private Journal migration is being prepared. Your existing history is unchanged.',
      },
      503,
    );
  await db.execute(
    sql`select begin_private_journal(${user.id}::uuid, ${uuidv7()}::uuid)`,
  );
  return c.json({ userId: user.id, ...(await journalStorage(user.id)) });
});
router.get('/export', async (c) => {
  const user = await getCurrentUser(c);
  const mode = await journalStorage(user.id);
  if (mode.mode === 'server')
    return c.json(
      { error: 'Begin migration before exporting a stable snapshot.' },
      409,
    );
  const parsed = z
    .object({
      entity: JournalExportEntity,
      after: z.uuidv7().optional(),
      migrationId: z.uuidv7(),
    })
    .safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: 'Invalid export cursor.' }, 400);
  if (parsed.data.migrationId !== mode.migrationId)
    return c.json(
      { error: 'This migration belongs to a different snapshot.' },
      409,
    );
  c.header('Cache-Control', 'no-store');
  return c.json(
    await exportJournalPage(user.id, parsed.data.entity, parsed.data.after),
  );
});
router.get('/manifest', async (c) => {
  const user = await getCurrentUser(c);
  const storage = await journalStorage(user.id);
  if (storage.mode === 'server')
    return c.json({ error: 'Begin migration first.' }, 409);
  c.header('Cache-Control', 'no-store');
  return c.json({
    migrationId: storage.migrationId,
    ...(await journalExportManifest(user.id)),
  });
});
router.post('/complete', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = z
    .object({
      migrationId: z.uuidv7(),
      sourceDigest: z.string().regex(/^[a-f0-9]{64}$/),
      vaultDigest: z.string().regex(/^[a-f0-9]{64}$/),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json({ error: 'A verified migration receipt is required.' }, 400);
  const storage = await journalStorage(user.id);
  if (
    storage.mode === 'server' ||
    storage.migrationId !== parsed.data.migrationId
  )
    return c.json({ error: 'Migration snapshot changed.' }, 409);
  if (
    storage.mode === 'private' &&
    storage.vaultReceipt === parsed.data.vaultDigest
  )
    return c.json({ userId: user.id, ...storage });
  if (
    (await journalExportManifest(user.id)).digest !== parsed.data.sourceDigest
  )
    return c.json(
      {
        error:
          'Journal export verification failed. Original records are preserved.',
      },
      409,
    );
  if (
    storage.mode === 'private' &&
    storage.vaultReceipt !== parsed.data.vaultDigest
  )
    return c.json(
      { error: 'A different vault receipt is already active.' },
      409,
    );
  await db
    .update(journalStorageState)
    .set({ mode: 'private', vaultReceipt: parsed.data.vaultDigest })
    .where(
      and(
        eq(journalStorageState.userId, user.id),
        eq(journalStorageState.migrationId, parsed.data.migrationId),
        eq(journalStorageState.mode, 'migrating'),
      ),
    );
  // Hosted originals deliberately remain. Removing them is a separately verified step.
  return c.json({ userId: user.id, ...(await journalStorage(user.id)) });
});
router.post('/remove-originals', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = z
    .object({
      migrationId: z.uuidv7(),
      vaultDigest: z.string().regex(/^[a-f0-9]{64}$/),
      confirmed: z.literal(true),
    })
    .safeParse(await c.req.json().catch(() => null));
  if (!parsed.success)
    return c.json(
      { error: 'Confirm removal after verifying your iCloud files.' },
      400,
    );
  const storage = await journalStorage(user.id);
  if (
    storage.mode !== 'private' ||
    storage.migrationId !== parsed.data.migrationId ||
    storage.vaultReceipt !== parsed.data.vaultDigest
  )
    return c.json(
      { error: 'A completed, verified private Journal migration is required.' },
      409,
    );
  await db.execute(
    sql`select remove_hosted_journal_originals(${user.id}::uuid, ${parsed.data.migrationId}::uuid, ${parsed.data.vaultDigest})`,
  );
  return c.json({ userId: user.id, ...(await journalStorage(user.id)) });
});
export default router;
