import { createHash } from 'node:crypto';
import { uuidv7 } from 'uuidv7';
import { and, eq, desc, inArray, repositoryRoutingEvents, repositoryRoutingReviews, tasks } from '@lucidity/db';
import { RepositoryRoutingEventSchema, type RepositoryRoutingEvent } from '@lucidity/shared';
import { db } from './db.js';
import { assertInvocationAccess } from './lucidInvocations.js';
import { ownedInvocation, routingTransaction } from './repositoryRouting.js';
import { withTaskActor } from './taskActivity.js';

/** The Fast AI review pattern with deterministic groups and atomic task receipts. */
export async function reviewRepositoryRouting(userId: string, computerId: string) {
  return routingTransaction(async () => {
    const previous = await db.select().from(repositoryRoutingReviews).where(eq(repositoryRoutingReviews.userId, userId));
    const reviewTasks = new Set(previous.map((row) => row.taskId));
    const rows = await db.select().from(repositoryRoutingEvents).where(and(eq(repositoryRoutingEvents.userId, userId),
      eq(repositoryRoutingEvents.computerId, computerId))).orderBy(desc(repositoryRoutingEvents.createdAt)).limit(500);
    const events = rows.map((row) => RepositoryRoutingEventSchema.parse(row.event));
    const decisions = new Map(events.filter((event) => event.kind === 'decision').map((event) => [event.decisionId, event]));
    const missing = [...new Set(events.map((event) => event.decisionId).filter((id) => !decisions.has(id)))];
    if (missing.length) {
      const originals = await db.select().from(repositoryRoutingEvents).where(and(eq(repositoryRoutingEvents.userId, userId), inArray(repositoryRoutingEvents.id, missing)));
      for (const row of originals) { const event = RepositoryRoutingEventSchema.parse(row.event); decisions.set(event.decisionId, event); }
    }
    const groups = new Map<string, RepositoryRoutingEvent[]>();
    for (const event of events) {
      if (event.result?.kind === 'needs_consent') continue;
      if (!(event.kind === 'correction' && event.previousRepositoryId !== event.selectedRepositoryId) &&
          !['failed', 'unresolved'].includes(event.outcome)) continue;
      try {
        const invocation = await ownedInvocation(userId, event.invocationId);
        if (invocation.taskId && reviewTasks.has(invocation.taskId)) continue;
        await assertInvocationAccess(invocation, userId);
      } catch { continue; }
      const decision = decisions.get(event.decisionId);
      const key = createHash('sha256').update(JSON.stringify([computerId, event.projectId,
        event.kind === 'correction' ? 'correction' : event.outcome, event.previousRepositoryId ?? event.selectedRepositoryId,
        event.kind === 'correction' ? event.selectedRepositoryId : null, decision?.result?.method ?? 'unknown',
        decision?.result?.promptVersion ?? 'unknown', decision?.result?.routingVersion ?? 'unknown',
        decision?.result?.retrievalVersion ?? 'unknown'])).digest('hex');
      groups.set(key, [...(groups.get(key) ?? []), event]);
    }
    let created = 0, updated = 0;
    for (const [groupKey, group] of groups) {
      if (created + updated >= 5) break;
      const old = previous.find((row) => row.groupKey === groupKey);
      if (!old && new Set(group.map((event) => event.invocationId)).size < 3) continue;
      const fresh = group.filter((event) => !old?.eventIds.includes(event.id));
      if (!fresh.length) continue;
      const evidence = fresh.slice(0, 20).map((event) => `- ${event.id}: request ${event.invocationId}, decision ${event.decisionId}; ${event.previousRepositoryId ?? event.selectedRepositoryId ?? 'no repository'}${event.kind === 'correction' ? ` to ${event.selectedRepositoryId ?? 'unresolved'}` : ''}; ${event.outcome}; ${event.reporter}, ${event.verification}.`).join('\n');
      const taskId = old?.taskId ?? uuidv7();
      if (!old) {
        await withTaskActor({ userId, kind: 'agent', agentClient: 'Repository routing review' }, (database) => database.insert(tasks).values({
          id: taskId, userId, title: `Repository routing: investigate repeated ${group[0]!.kind === 'correction' ? 'corrections' : group[0]!.outcome}`,
          description: `Three or more distinct requests show this pattern. Review the linked evidence before treating a tentative agent correction as a confirmed mistake.\n\n${evidence}\n\nInspect packages/decisions/src/repositoryRouting.ts and apps/api/src/lib/repositoryLearning.ts. Reproduce with held-out and reordered candidates using repositoryReplay before proposing a routing change. This task does not authorize automatic rollout.\n\nRepository review key: ${groupKey}`,
        }));
        created++;
      } else {
        const [task] = await db.select().from(tasks).where(eq(tasks.id, taskId));
        // Keep the stable receipt after closure/deletion. Never recreate or disclose to a moved/shared task.
        const description = `${task?.description ?? ''}\n\nAdditional routing evidence:\n${evidence}`;
        if (task && task.userId === userId && !task.projectId && !task.deletedAt && task.status !== 'completed' && description.length <= 30_000) {
          await withTaskActor({ userId, kind: 'agent', agentClient: 'Repository routing review' }, (database) => database.update(tasks)
            .set({ description, updatedAt: new Date() }).where(eq(tasks.id, taskId)));
          updated++;
        }
      }
      const eventIds = [...new Set([...(old?.eventIds ?? []), ...fresh.map((event) => event.id)])].slice(-1000);
      await db.insert(repositoryRoutingReviews).values({ id: old?.id ?? uuidv7(), userId, groupKey, taskId, eventIds })
        .onConflictDoUpdate({ target: [repositoryRoutingReviews.userId, repositoryRoutingReviews.groupKey], set: { eventIds, updatedAt: new Date() } });
    }
    return { created, updated };
  });
}
