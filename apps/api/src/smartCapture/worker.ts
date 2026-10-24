import { JevDecisionClient, analyzeCapture, type DecisionClient } from '@lucidity/decisions';
import { CaptureContextSchema } from '@lucidity/shared';
import { captureJobs, captureAttempts, captureServiceState, featureGrants, tasks, projects, and, eq, inArray, isNull, desc, sql } from '@lucidity/db';
import { db } from '../lib/db.js';
import { FastAiLimitError, meteredDecisionClient } from '../lib/fastAiUsage.js';
import { accessibleProjectIds, assertTaskAccess, taskAccessCondition } from '../lib/authz.js';
import { smartCaptureConfig } from './config.js';
import { startTaskWorker } from '../lib/taskWorkers.js';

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
  let providerStarted = false;
  const pauseService = (reason: string) => db.execute(sql`select pause_capture_service(${reason})`);
  const finishFailure = async (reason: string) => {
    await db.update(captureJobs).set({ status: 'failed', reason, charged: providerStarted,
      finishedAt: new Date(), token: null }).where(and(eq(captureJobs.id, id),
      eq(captureJobs.token, token), eq(captureJobs.status, 'processing')));
    if (!providerStarted) await db.delete(captureAttempts).where(eq(captureAttempts.id, token));
  };
  try {
    const [task] = await db.select().from(tasks).where(eq(tasks.id, job.taskId));
    const [grant] = await db.select().from(featureGrants).where(eq(featureGrants.id, job.grantId));
    if (!task || !grant || task.captureRevision !== job.taskRevision) {
      await finishFailure('task_changed'); return true;
    }
    // The creator can lose access between capture and execution.
    await assertTaskAccess(job.userId, task, 'write');
    const context = CaptureContextSchema.safeParse(task.captureContext);
    const capture = context.success ? context.data : undefined;
    const projectLocked = Boolean(task.projectId || task.assigneeId || task.milestoneId || capture?.lockedFields?.includes('project'));
    const projectScope = grant.organizationId ? eq(projects.organizationId, grant.organizationId)
      : and(isNull(projects.organizationId), eq(projects.userId, job.userId));
    const writable = await accessibleProjectIds(job.userId, 'write');
    // A personal capture may be filed into any project the user can write to, including a
    // company's, so "prep Neucleosoft invoice" can suggest the Neucleosoft project. Projects the
    // user doesn't own go to the provider as a name only; their descriptions and tasks never do.
    // Company-funded analysis stays inside that company.
    const rows = !projectLocked && writable.length ? await db.select({
      id: projects.id, name: projects.name, description: projects.description,
      organizationId: projects.organizationId, userId: projects.userId,
    }).from(projects).where(and(inArray(projects.id, writable), eq(projects.isArchived, false),
      grant.organizationId ? projectScope : undefined, sql`${projects.key} IS DISTINCT FROM 'PROC'`)) : [];
    const destinations = rows
      .sort((a, b) => overlap(task.title, b.name) - overlap(task.title, a.name)).slice(0, 20)
      .map(p => ({
        id: p.id, name: p.name,
        description: grant.organizationId || (p.organizationId === null && p.userId === job.userId) ? p.description : null,
      }));
    let readable = await accessibleProjectIds(job.userId, 'read');
    const scopedProjects = readable.length ? await db.select({ id: projects.id }).from(projects)
      .where(and(inArray(projects.id, readable), projectScope, sql`${projects.key} IS DISTINCT FROM 'PROC'`)) : [];
    readable = scopedProjects.map(p => p.id);
    const candidates = await db.select({ id: tasks.id, title: tasks.title, dueDate: tasks.dueDate })
      .from(tasks).where(and(
        taskAccessCondition(job.userId, readable),
        // Company-funded analysis never includes personal Inbox data.
        grant.organizationId ? (readable.length ? inArray(tasks.projectId, readable) : sql`false`) : undefined,
        sql`${tasks.id} <> ${task.id}`, sql`${tasks.status} <> 'completed'`, isNull(tasks.parentTaskId),
        sql`NOT EXISTS (SELECT 1 FROM requests r WHERE r.task_id = ${tasks.id})`,
      )).orderBy(desc(tasks.createdAt)).limit(200);
    const duplicates = candidates.sort((a, b) => overlap(task.title, b.title) - overlap(task.title, a.title))
      .filter(t => overlap(task.title, t.title) > 0).slice(0, 15)
      .map(t => ({ ...t, dueDate: t.dueDate?.toISOString() ?? null }));
    // Recheck the grant immediately before transmitting state, not only at claim.
    const eligible = await db.execute(sql`select capture_grant_matches(${grant.id}::uuid,
      ${job.userId}::uuid, ${task.projectId}::uuid) as allowed`);
    if (!(eligible as unknown as { rows: { allowed: boolean }[] }).rows[0]?.allowed) {
      await finishFailure('access_changed'); return true;
    }
    const client = meteredDecisionClient(options.client, { userId: job.userId, source: 'capture',
      dailyLimit: options.dailyLimit, attemptId: token, onStart: () => { providerStarted = true; } });
    const { result, suggestions } = await analyzeCapture(client, {
      text: task.title,
      capturedAt: capture?.capturedAt ?? task.createdAt!.toISOString(),
      timeZone: capture?.timeZone,
      projectLocked,
      dateLocked: Boolean(task.dueDate || capture?.lockedFields?.includes('date')),
      projects: destinations, duplicates,
    }, options.thresholds ?? CAPTURE_THRESHOLDS, options.signal);
    if (!result.ok && ['authentication', 'billing', 'rate_limit'].includes(result.reason)) {
      await db.execute(sql`select defer_task_capture(${id}::uuid, ${token}::uuid, ${result.reason})`);
      return false;
    }
    const outage = !result.ok && ['unavailable', 'timeout', 'invalid_response'].includes(result.reason);
    // Do not replay an uncertain/billed request. Pause all replicas before
    // finishing this job so the rest of the queue survives a provider outage.
    if (outage) await pauseService(result.reason);
    if (result.ok) await db.update(captureServiceState).set({ failures: 0 }).where(and(
      eq(captureServiceState.id, 'jev'),
      sql`(${captureServiceState.pausedUntil} IS NULL OR ${captureServiceState.pausedUntil} <= now())`,
    ));
    if (suggestions?.date) {
      const date = suggestions.date;
      const today = new Intl.DateTimeFormat('en-CA', { timeZone: date.timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
      if ((date.precision === 'time' && new Date(date.dueDate).getTime() < Date.now()) ||
        (date.precision === 'date' && date.localDate < today)) {
        delete suggestions.date;
        suggestions.notices.push('past_date');
      }
    }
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
    if (outage) return false;
  } catch (error) {
    if (error instanceof FastAiLimitError && !providerStarted) {
      if (error.code === 'duplicate') return true;
      if (error.code === 'service_paused') {
        await db.execute(sql`update capture_jobs set status = 'pending', reason = 'service_limit', charged = false,
          token = null, lease_until = null, available_at = (select paused_until from capture_service_state where id = 'jev')
          where id = ${id}::uuid and token = ${token}::uuid`);
        await db.delete(captureAttempts).where(eq(captureAttempts.id, token));
        return false;
      }
      await db.update(captureJobs).set({ status: 'skipped', reason: error.code === 'weekly_limit' ? 'quota_exhausted' : 'service_limit',
        charged: false, finishedAt: new Date(), token: null }).where(and(eq(captureJobs.id, id), eq(captureJobs.token, token)));
      await db.delete(captureAttempts).where(eq(captureAttempts.id, token));
      return true;
    }
    // No raw provider exceptions, task text, SQL bindings, or credentials in logs.
    await finishFailure('processing_failed');
    if (providerStarted && !options.signal?.aborted) {
      await pauseService('processing_failed');
      return false;
    }
  }
  return true;
}

export async function nextCaptureAt(): Promise<number | null> {
  const result = await db.execute(sql`
    SELECT extract(epoch FROM min(greatest(
      CASE WHEN status = 'pending' THEN available_at ELSE lease_until END,
      (SELECT paused_until FROM capture_service_state WHERE id = 'jev')
    ))) * 1000 AS next_at FROM capture_jobs
    WHERE status IN ('pending', 'processing') AND task_id IS NOT NULL
  `);
  const at = result.rows[0]?.next_at;
  return at == null ? null : Number(at);
}

/** Explicit server opt-in. No Keychain lookup, SDK executors, or network work at import time. */
export function startSmartCaptureWorker(env: NodeJS.ProcessEnv = process.env) {
  const config = smartCaptureConfig(env);
  if (!config.enabled) {
    if (config.reason !== 'disabled') console.error(`Smart capture disabled: ${config.reason}.`);
    return async () => {};
  }
  const { dailyLimit } = config;
  const client = new JevDecisionClient({ apiKey: config.apiKey });
  return startTaskWorker({
    run: async (signal) => {
      for (let i = 0; i < 5 && !signal.aborted; i++) {
        if (!await processNextCapture({ client, dailyLimit, signal })) break;
      }
      return signal.aborted ? null : nextCaptureAt();
    },
    onError: () => { console.error('Smart capture worker could not process its queue.'); },
  });
}
