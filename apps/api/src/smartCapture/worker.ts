import { JevDecisionClient, analyzeCapture, type DecisionClient } from '@lucidity/decisions';
import { CaptureContextSchema } from '@lucidity/shared';
import { captureJobs, featureGrants, tasks, projects, and, eq, inArray, isNull, desc, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { accessibleProjectIds, assertTaskAccess, taskAccessCondition } from '../lib/authz.js';

type Thresholds = { project: number; date: number; duplicate: number };
export const CAPTURE_THRESHOLDS: Thresholds = { project: 0.95, date: 0.95, duplicate: 0.98 };

function overlap(a: string, b: string): number {
  const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  const left = new Set(words(a));
  return words(b).filter(w => left.has(w)).length;
}

export async function processNextCapture(options: {
  client: DecisionClient;
  dailyLimit: number;
  thresholds?: Thresholds;
  signal?: AbortSignal;
}): Promise<boolean> {
  if (options.signal?.aborted) return false;
  const claim = await db.execute(sql`select id from claim_task_capture(${options.dailyLimit})`);
  const id = (claim as unknown as { rows: { id: string }[] }).rows[0]?.id;
  if (!id) return false;
  const [job] = await db.select().from(captureJobs).where(eq(captureJobs.id, id));
  if (!job || job.status !== 'processing' || !job.taskId || !job.token) return true;
  const token = job.token;
  const finishFailure = async (reason: string) => {
    await db.update(captureJobs).set({ status: 'failed', reason, charged: false,
      finishedAt: new Date(), token: null }).where(and(eq(captureJobs.id, id),
      eq(captureJobs.token, token), eq(captureJobs.status, 'processing')));
  };
  try {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, job.taskId));
    const [grant] = await db.select().from(featureGrants).where(eq(featureGrants.id, job.grantId));
    if (!task || !grant || task.captureRevision !== job.taskRevision) {
      await finishFailure('task_changed'); return true;
    }
    // The creator can lose access between capture and execution.
    await assertTaskAccess(job.userId, task, 'write');
    const writable = await accessibleProjectIds(job.userId, 'write');
    let destinations = writable.length ? await db.select({
      id: projects.id, name: projects.name, description: projects.description,
    }).from(projects).where(and(inArray(projects.id, writable), eq(projects.isArchived, false),
      grant.organizationId ? eq(projects.organizationId, grant.organizationId) : undefined)) : [];
    destinations = destinations.sort((a, b) => overlap(task.title, b.name) - overlap(task.title, a.name)).slice(0, 20);
    let readable = await accessibleProjectIds(job.userId, 'read');
    if (grant.organizationId) {
      const orgProjects = readable.length ? await db.select({ id: projects.id }).from(projects)
        .where(and(inArray(projects.id, readable), eq(projects.organizationId, grant.organizationId))) : [];
      readable = orgProjects.map(p => p.id);
    }
    const candidates = await db.select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate })
      .from(tasks).where(and(
        taskAccessCondition(job.userId, readable),
        // Company-funded analysis never includes personal Inbox data.
        grant.organizationId ? (readable.length ? inArray(tasks.projectId, readable) : sql`false`) : undefined,
        sql`${tasks.id} <> ${task.id}`, sql`${tasks.status} <> 'completed'`, isNull(tasks.parentTaskId),
      )).orderBy(desc(tasks.createdAt)).limit(200);
    const duplicates = candidates.sort((a, b) => overlap(task.title, b.title) - overlap(task.title, a.title))
      .filter(t => overlap(task.title, t.title) > 0).slice(0, 15)
      .map(t => ({ ...t, dueDate: t.dueDate?.toISOString() ?? null }));
    const context = CaptureContextSchema.safeParse(task.captureContext);
    const capture = context.success ? context.data : undefined;
    // Recheck the grant immediately before transmitting state, not only at claim.
    const eligible = await db.execute(sql`select capture_grant_matches(${grant.id}::uuid,
      ${job.userId}::uuid, ${task.projectId}::uuid) as allowed`);
    if (!(eligible as unknown as { rows: { allowed: boolean }[] }).rows[0]?.allowed) {
      await finishFailure('access_changed'); return true;
    }
    const { result, suggestions } = await analyzeCapture(options.client, {
      text: task.title,
      capturedAt: capture?.capturedAt ?? task.createdAt!.toISOString(),
      timeZone: capture?.timeZone,
      projectLocked: Boolean(task.projectId || task.assigneeId || task.milestoneId || capture?.lockedFields?.includes('project')),
      dateLocked: Boolean(task.dueDate || capture?.lockedFields?.includes('date')),
      projects: destinations, duplicates,
    }, options.thresholds ?? CAPTURE_THRESHOLDS, options.signal);
    const metrics = result.ok ? {
      model: result.model, elapsedMs: result.elapsedMs, usage: result.usage,
      costUsd: result.costUsd, marketCostUsd: result.marketCostUsd,
    } : { reason: result.reason, elapsedMs: result.elapsedMs, status: result.status };
    await db.execute(sql`
      UPDATE capture_jobs j SET
        status = CASE WHEN t.capture_revision <> j.task_revision THEN 'stale'
          WHEN NOT capture_grant_matches(j.grant_id, j.user_id, t.project_id) THEN 'skipped'
          ELSE ${result.ok ? 'ready' : 'failed'} END,
        suggestions = CASE WHEN t.capture_revision = j.task_revision
          AND capture_grant_matches(j.grant_id, j.user_id, t.project_id)
          THEN ${JSON.stringify(suggestions ?? null)}::jsonb ELSE NULL END,
        metrics = ${JSON.stringify(metrics)}::jsonb, charged = ${result.ok},
        reason = ${result.ok ? null : result.reason}, finished_at = now(), token = NULL
      FROM tasks t WHERE j.id = ${id}::uuid AND j.token = ${token}::uuid
        AND j.status = 'processing' AND t.id = j.task_id
    `);
  } catch {
    // No raw provider exceptions, task text, SQL bindings, or credentials in logs.
    await finishFailure('processing_failed');
  }
  return true;
}

/** Explicit server opt-in. No Keychain lookup, SDK executors, or network work at import time. */
export function startSmartCaptureWorker(env: NodeJS.ProcessEnv = process.env) {
  if (env.JEV_CAPTURE_ENABLED !== 'true') return async () => {};
  const key = env.AI_GATEWAY_API_KEY?.trim();
  const dailyLimit = Number(env.JEV_CAPTURE_DAILY_LIMIT);
  if (!key || !Number.isInteger(dailyLimit) || dailyLimit < 1 || dailyLimit > 1_000_000)
    throw new Error('Smart capture requires a server AI_GATEWAY_API_KEY and JEV_CAPTURE_DAILY_LIMIT (1–1000000).');
  const client = new JevDecisionClient({ apiKey: key });
  const controller = new AbortController();
  let active: Promise<void> | undefined;
  const tick = () => {
    if (active || controller.signal.aborted) return;
    active = (async () => {
      for (let i = 0; i < 5 && !controller.signal.aborted; i++) {
        if (!await processNextCapture({ client, dailyLimit, signal: controller.signal })) break;
      }
    })().catch(() => { console.error('Smart capture worker could not process its queue.'); })
      .finally(() => { active = undefined; });
  };
  const timer = setInterval(tick, 1000);
  timer.unref();
  tick();
  return async () => { clearInterval(timer); controller.abort(); await active; };
}
