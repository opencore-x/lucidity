import { uuidv7 } from 'uuidv7';
import { and, eq, desc, repositoryAssociations, tasks } from '@lucidity/db';
import type { InvocationRouting, RepositoryCandidate } from '@lucidity/shared';
import { db } from './db.js';
import { assertInvocationAccess, type InvocationRow } from './lucidInvocations.js';
import { ownedInvocation, routingConflict } from './repositoryRouting.js';

export async function repositoryScopes(row: InvocationRow) {
  const [task] = row.taskId ? await db.select().from(tasks).where(eq(tasks.id, row.taskId)) : [];
  return { task, scopes: [row.taskId ? `task:${row.taskId}` : `conversation:${row.conversationId}`,
    ...(task?.projectId ? [`project:${task.projectId}`] : [])] };
}
export async function saveRepositoryAssociation(row: InvocationRow, routing: InvocationRouting, repo: RepositoryCandidate,
  decisionId: string, kind: 'link' | 'learned', requestedScope?: string) {
  const { scopes } = await repositoryScopes(row);
  const scope = requestedScope ?? scopes.at(-1)!;
  if (!scopes.includes(scope)) throw routingConflict();
  await db.insert(repositoryAssociations).values({ id: uuidv7(), userId: row.userId, computerId: routing.computerId,
    scope, kind, repositoryId: repo.id, metadataRevision: repo.metadataRevision, invocationId: row.id, decisionId })
    .onConflictDoUpdate({ target: [repositoryAssociations.userId, repositoryAssociations.computerId, repositoryAssociations.scope, repositoryAssociations.kind],
      set: { repositoryId: repo.id, metadataRevision: repo.metadataRevision, invocationId: row.id, decisionId, removedAt: null, updatedAt: new Date() } });
}
/** Never retrieve another user's/project's/computer's choice, a moved source or a stale checkout. */
export async function repositoryLearning(row: InvocationRow, routing: InvocationRouting) {
  const { scopes, task } = await repositoryScopes(row);
  const rows = await db.select().from(repositoryAssociations).where(and(eq(repositoryAssociations.userId, row.userId),
    eq(repositoryAssociations.computerId, routing.computerId))).orderBy(desc(repositoryAssociations.updatedAt)).limit(100);
  const associations: typeof rows = [], examples: Array<{ taskTitle: string; repositoryId: string }> = [];
  for (const association of rows) {
    if (association.removedAt || !routing.candidates.some((repo) => repo.id === association.repositoryId && repo.metadataRevision === association.metadataRevision)) continue;
    try {
      const source = await ownedInvocation(row.userId, association.invocationId);
      await assertInvocationAccess(source, row.userId);
      const sourceScope = await repositoryScopes(source);
      if (!sourceScope.scopes.includes(association.scope)) continue;
      const relevant = scopes.includes(association.scope);
      if (relevant) associations.push(association);
      if (examples.length < 5 && task?.projectId && sourceScope.task?.projectId === task.projectId &&
          sourceScope.task && !examples.some((item) => item.taskTitle === sourceScope.task!.title))
        examples.push({ taskTitle: sourceScope.task.title.slice(0, 500), repositoryId: association.repositoryId });
    } catch { /* deleted source or access withdrawn */ }
  }
  const linked = scopes.map((scope) => associations.find((item) => item.kind === 'link' && item.scope === scope)).find(Boolean);
  const learned = associations.find((item) => item.kind === 'learned');
  return { associations, scopes, linkedRepositoryId: linked?.repositoryId, confirmedRepositoryId: learned?.repositoryId, examples };
}
