import { uuidv7 } from 'uuidv7';
import { computers, lucidInvocations, repositoryRoutingConsents, repositoryRoutingEvents, tasks, and, eq, sql } from '@lucidity/db';
import { InvocationRoutingSchema, RepositoryRoutingEventSchema, ROUTING_CONSENT_VERSION, type InvocationRouting, type RepositoryRoutingEvent } from '@lucidity/shared';
import { db, withDatabaseTransaction } from './db.js';
import { createError } from './errors.js';
import { invocationContextHash, invocationContext, type InvocationRow } from './lucidInvocations.js';

export const routingOf = (row: InvocationRow) => row.routing ? InvocationRoutingSchema.parse(row.routing) : null;
export const routingConflict = () => createError('ROUTING_CHANGED', 'This request changed. Refresh its repository controls.', 409);

export function routingTransaction<T>(work: () => Promise<T>) {
  return withDatabaseTransaction(async () => {
    await db.execute(sql`SELECT pg_advisory_xact_lock(721439811123)`);
    await db.execute(sql`SELECT pg_advisory_xact_lock(746382019)`);
    return work();
  });
}
export async function ownedInvocation(userId: string, id: string, lock = false) {
  const query = db.select().from(lucidInvocations).where(and(eq(lucidInvocations.id, id), eq(lucidInvocations.userId, userId)));
  const [row] = await (lock ? query.for('update') : query);
  if (!row) throw createError('NOT_FOUND', 'Request not found.', 404);
  return row;
}
export async function currentRoutingContext(row: InvocationRow) {
  if (!['queued', 'running'].includes(row.status)) throw routingConflict();
  const context = await invocationContext(row);
  if (row.contextHash && invocationContextHash(context) !== row.contextHash) throw routingConflict();
  return context;
}
export async function assertRoutingComputer(row: InvocationRow, computerId: string, claimToken: string) {
  const [computer] = await db.select().from(computers).where(eq(computers.userId, row.userId));
  if (computer?.id !== computerId || row.claimToken !== claimToken || row.status !== 'running') throw routingConflict();
  const routing = routingOf(row);
  if (routing && routing.computerId !== computerId) throw routingConflict();
}
export async function routingConsent(userId: string) {
  const [row] = await db.select().from(repositoryRoutingConsents).where(eq(repositoryRoutingConsents.userId, userId));
  return row?.granted === true && row.disclosureVersion === ROUTING_CONSENT_VERSION;
}
export async function saveRouting(row: InvocationRow, routing: InvocationRouting, detail: string, status?: InvocationRow['status']) {
  await db.update(lucidInvocations).set({ routing: InvocationRoutingSchema.parse(routing), detail,
    updatedAt: new Date(), heartbeatAt: new Date(), ...(status ? { status } : {}) }).where(eq(lucidInvocations.id, row.id));
}
export async function writeRoutingEvent(row: InvocationRow, routing: InvocationRouting,
  value: Pick<RepositoryRoutingEvent, 'decisionId' | 'kind' | 'selectedRepositoryId' | 'reporter' | 'verification' | 'reason' | 'outcome'>
    & Partial<Pick<RepositoryRoutingEvent, 'id' | 'previousRepositoryId' | 'result' | 'evidence'>>) {
  const [task] = row.taskId ? await db.select({ projectId: tasks.projectId }).from(tasks).where(eq(tasks.id, row.taskId)) : [];
  const event = RepositoryRoutingEventSchema.parse({ version: 1, id: uuidv7(), invocationId: row.id,
    computerId: routing.computerId, projectId: task?.projectId ?? null, candidates: routing.candidates, evidence: [], ...value });
  await db.insert(repositoryRoutingEvents).values({ id: event.id, userId: row.userId, invocationId: row.id,
    computerId: routing.computerId, projectId: event.projectId, decisionId: event.decisionId, event }).onConflictDoNothing();
  return event;
}
