import { Hono } from 'hono';
import { assertTaskTreeWrite } from '../lib/taskTree.js';
import { getAuth } from '@hono/clerk-auth';
import { z } from 'zod';
import { uuidv7 } from 'uuidv7';
import { captureJobs, captureServiceState, featureGrants, tasks, projects, users, organizations, eq, and, sql, desc } from '@lucidity/db';
import type { CaptureSuggestions } from '@lucidity/decisions';
import { AiConsentInputSchema, type SmartCaptureReview } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { fastAiUsage, fastAiUsageState } from '../lib/fastAiUsage.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import { getCurrentUser, callerUsedApiKey } from '../lib/auth.js';
import { smartCaptureConfig } from '../smartCapture/config.js';
import { aiConsentState, recordAiConsent } from '../lib/aiConsent.js';
import { accessibleProjectIds, assertAssignable, assertProjectAccess, assertTaskAccess } from '../lib/authz.js';

export const captureReviewRouter = new Hono();
captureReviewRouter.get('/:id/analysis', async c => {
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid task' }, 400);
  const user = await getCurrentUser(c);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('id')));
  if (!task) return c.json({ error: 'Task not found' }, 404);
  await assertTaskAccess(user.id, task, 'read');
  // Suggestions may refer to other personal tasks. Only the capturing user sees them.
  if (task.userId !== user.id) return c.json(null);
  const [job] = await db.select().from(captureJobs).where(and(eq(captureJobs.taskId, task.id), eq(captureJobs.userId, user.id)));
  if (!job) return c.json(null);
  const suggestions = (job.suggestions ?? {}) as Partial<CaptureSuggestions>;
  const review: SmartCaptureReview = { status: job.status as SmartCaptureReview['status'] };
  review.pollAfterMs = null;
  if (smartCaptureConfig().enabled && ['pending', 'processing'].includes(job.status)) {
    const [service] = await db.select().from(captureServiceState).where(eq(captureServiceState.id, 'jev'));
    review.pollAfterMs = Math.max(2000, job.availableAt.getTime() - Date.now(), (service?.pausedUntil?.getTime() ?? 0) - Date.now());
  }
  if (job.status === 'ready' && job.taskRevision !== task.captureRevision) review.status = 'stale';
  if (job.status === 'applied' && job.appliedRevision !== task.captureRevision) review.status = 'stale';
  if (review.status === 'ready' || review.status === 'applied') {
    if (suggestions.project) {
      try {
        await assertProjectAccess(user.id, suggestions.project.id, 'write');
        const [project] = await db.select().from(projects).where(eq(projects.id, suggestions.project.id));
        if (project && !project.isArchived) review.project = { id: project.id, name: project.name };
      } catch { /* Removed membership: do not expose the saved name. */ }
    }
    if (suggestions.date) {
      const { dueDate, label, precision, timeZone } = suggestions.date;
      review.date = { dueDate, label, precision, timeZone };
    }
    if (suggestions.duplicate) {
      const [duplicate] = await db.select().from(tasks).where(eq(tasks.id, suggestions.duplicate.id));
      if (duplicate) try {
        await assertTaskAccess(user.id, duplicate, 'read');
        review.duplicate = { id: duplicate.id, title: duplicate.title };
      } catch { /* A previously readable task can become private. */ }
    }
    if (suggestions.notices?.includes('needs_clarification')) review.message = 'This may contain several tasks or an unclear instruction. You can edit it directly.';
    else if (suggestions.notices?.some(n => n !== 'missing_timezone')) review.message = 'The date or time needs clarification. You can set it directly.';
  }
  if (review.status === 'skipped' && job.reason === 'quota_exhausted') review.message = 'Your Fast AI allowance is used up. Your task is saved.';
  if (review.status === 'stale') review.message = 'This task changed after analysis. Your edits have been kept.';
  if (review.status === 'failed') review.message = 'Smart capture was unavailable. Your task is saved.';
  return c.json(review);
});

captureReviewRouter.post('/:id/analysis', async c => {
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid task' }, 400);
  const user = await getCurrentUser(c);
  const input = z.object({ action: z.enum(['apply', 'dismiss', 'undo', 'acknowledge']) }).strict().safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: 'Choose apply, dismiss, undo, or acknowledge.' }, 400);
  const [task] = await db.select().from(tasks).where(eq(tasks.id, c.req.param('id')));
  if (!task || task.userId !== user.id) return c.json({ error: 'Suggestion not found' }, 404);
  await assertTaskAccess(user.id, task, 'write');
  const [job] = await db.select().from(captureJobs).where(and(eq(captureJobs.taskId, task.id), eq(captureJobs.userId, user.id)));
  const destination = (job?.suggestions as CaptureSuggestions | null)?.project?.id;
  if (input.data.action === 'apply' && destination) {
    await assertProjectAccess(user.id, destination, 'write');
    if (task.assigneeId) await assertAssignable(task.assigneeId, destination, task.userId);
  }
  await assertTaskTreeWrite(task.id, user.id);
  const writable = await accessibleProjectIds(user.id, 'write');
  try {
    await withTaskActor(taskActor(c, user.id), (database) => database.execute(
      sql`select review_task_capture(${user.id}::uuid, ${task.id}::uuid,
      ${input.data.action}, ARRAY(SELECT jsonb_array_elements_text(${JSON.stringify(writable)}::jsonb)::uuid))`));
  } catch (error) {
    const code = (error as { cause?: { code?: string }; code?: string }).cause?.code ?? (error as { code?: string }).code;
    if (code === 'P0457') return c.json({ error: 'The task or suggestion changed. Refresh it before trying again.' }, 409);
    throw error;
  }
  const [updated] = await db.select().from(tasks).where(eq(tasks.id, task.id));
  return c.json(updated);
});

const GrantInput = z.object({
  userId: z.uuid().optional(), organizationId: z.uuid().optional(),
  source: z.enum(['subscription', 'complimentary', 'sponsored']),
  monthlyLimit: z.number().int().min(1).max(1_000_000),
  memberLimit: z.number().int().min(1).max(1_000_000).optional(),
  reason: z.string().trim().min(1).max(500),
  startsAt: z.iso.datetime({ offset: true }).optional(), endsAt: z.iso.datetime({ offset: true }).optional(),
}).strict().refine(x => Boolean(x.userId) !== Boolean(x.organizationId), 'Choose one recipient');

export const smartCaptureRouter = new Hono();
smartCaptureRouter.get('/usage', async c => c.json(await fastAiUsage((await getCurrentUser(c)).id)));
smartCaptureRouter.get('/access', async c => {
  const user = await getCurrentUser(c);
  const projectId = c.req.query('project_id');
  if (projectId) {
    if (!z.uuid().safeParse(projectId).success) return c.json({ error: 'Invalid project' }, 400);
    await assertProjectAccess(user.id, projectId, 'write');
  }
  const result = await db.execute(sql`
    SELECT g.id, g.source, g.monthly_limit, g.member_limit,
      (SELECT count(*)::int FROM capture_jobs j WHERE j.grant_id = g.id AND j.charged
        AND j.reserved_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS used,
      (SELECT count(*)::int FROM capture_jobs j WHERE j.grant_id = g.id AND j.user_id = ${user.id}::uuid AND j.charged
        AND j.reserved_at >= date_trunc('month', now() AT TIME ZONE 'UTC') AT TIME ZONE 'UTC') AS member_used
    FROM feature_grants g WHERE capture_grant_matches(g.id, ${user.id}::uuid, ${projectId ?? null}::uuid)
    ORDER BY (g.organization_id IS NOT NULL) DESC, g.created_at, g.id LIMIT 1
  `);
  const grant = (result as unknown as { rows: { id: string; source: string; monthly_limit: number; member_limit: number | null; used: number; member_used: number }[] }).rows[0];
  const { usage, canReserve } = await fastAiUsageState(user.id);
  const weeklyExhausted = !canReserve;
  const now = new Date();
  const resetsAt = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
  return c.json({ enabled: smartCaptureConfig().enabled, eligible: Boolean(grant),
    remaining: grant && !weeklyExhausted ? Math.max(0, Math.min(grant.monthly_limit - grant.used,
      grant.member_limit === null ? Infinity : grant.member_limit - grant.member_used)) : 0,
    resetsAt: weeklyExhausted ? usage.windows[0]!.resetsAt : resetsAt });
});

// The person's own answer to "may task text go to the AI provider". An API key is an
// automation, not the person, so it can read the answer but not give it.
smartCaptureRouter.get('/consent', async c => c.json(await aiConsentState((await getCurrentUser(c)).id)));
smartCaptureRouter.put('/consent', async c => {
  const user = await getCurrentUser(c);
  if (callerUsedApiKey(c)) return c.json({ error: 'Answer this in the Lucidity app.' }, 403);
  const input = AiConsentInputSchema.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: 'Choose whether to allow AI features.' }, 400);
  return c.json(await recordAiConsent(user.id, input.data.granted));
});

// Lucidity service operators only. Being an organization owner is not permission
// to grant oneself a paid feature. No client-writable Clerk metadata is trusted.
smartCaptureRouter.use('/grants/*', async (c, next) => {
  // Agent/computer/shortcut API keys must not administer paid access, even when
  // they belong to the service operator. Require an authenticated human session.
  if (callerUsedApiKey(c)) return c.json({ error: 'Not found' }, 404);
  const session = getAuth(c);
  if (!session?.userId || !session.sessionId) return c.json({ error: 'Not found' }, 404);
  const user = await getCurrentUser(c);
  const operators = (process.env.LUCIDITY_BILLING_ADMIN_IDS ?? '').split(',').map(s => s.trim());
  if (!operators.includes(user.id)) return c.json({ error: 'Not found' }, 404);
  await next();
});
smartCaptureRouter.get('/grants/', async c => c.json(await db.select().from(featureGrants).orderBy(desc(featureGrants.createdAt)).limit(200)));
smartCaptureRouter.post('/grants/', async c => {
  const user = await getCurrentUser(c);
  const input = GrantInput.safeParse(await c.req.json().catch(() => null));
  if (!input.success) return c.json({ error: input.error.flatten() }, 400);
  const recipient = input.data.userId
    ? await db.select({ id: users.id }).from(users).where(eq(users.id, input.data.userId))
    : await db.select({ id: organizations.id }).from(organizations).where(eq(organizations.id, input.data.organizationId!));
  if (!recipient.length) return c.json({ error: 'Recipient not found' }, 404);
  const startsAt = input.data.startsAt ? new Date(input.data.startsAt) : new Date();
  const endsAt = input.data.endsAt ? new Date(input.data.endsAt) : null;
  if (endsAt && endsAt <= startsAt) return c.json({ error: 'Expiry must follow the start date.' }, 400);
  const [created] = await db.insert(featureGrants).values({ ...input.data, id: uuidv7(), feature: 'smart_capture',
    startsAt, endsAt, grantedBy: user.id }).onConflictDoNothing().returning();
  return created ? c.json(created, 201) : c.json({ error: 'This recipient already has a grant. Revoke it before replacing it.' }, 409);
});
smartCaptureRouter.post('/grants/:id/revoke', async c => {
  if (!z.uuid().safeParse(c.req.param('id')).success) return c.json({ error: 'Invalid grant' }, 400);
  const [grant] = await db.update(featureGrants).set({ revokedAt: new Date() })
    .where(eq(featureGrants.id, c.req.param('id'))).returning();
  return grant ? c.json(grant) : c.json({ error: 'Grant not found' }, 404);
});
