import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  proposals,
  journalObservations,
  journalSegments,
  journalDays,
  tasks,
  projects,
  eq,
  and,
  desc,
  inArray,
} from '@lucidity/db';
import {
  CreateProposalSchema,
  AcceptProposalSchema,
  RejectProposalSchema,
  TaskProposalPayloadSchema,
  LinkProposalPayloadSchema,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';

const router = new Hono();

/**
 * The review queue — everything Lucid inferred, waiting to be accepted.
 *
 * The rule the whole thing exists for: nothing inferred becomes real without passing through
 * here. One wrong silent inference ("you have a walking habit") costs more than ten it asked
 * about, because it poisons trust in the weekly review too.
 */

const PAGE_SIZE = 50;

// GET /api/proposals?status=pending — the queue, with the words behind each row.
//
// Evidence is joined and the quote sliced HERE rather than shipping offsets to the client.
// The offsets index into the effective transcript (a correction when one exists), and having
// two places that know that rule is how they drift apart and start quoting the wrong span.
router.get('/', async (c) => {
  const user = await getCurrentUser(c);

  const statusParam = c.req.query('status') ?? 'pending';
  if (!['pending', 'accepted', 'rejected', 'all'].includes(statusParam)) {
    return c.json({ error: 'status must be pending, accepted, rejected or all' }, 400);
  }

  const rows = await db
    .select()
    .from(proposals)
    .where(
      statusParam === 'all'
        ? eq(proposals.userId, user.id)
        : and(
            eq(proposals.userId, user.id),
            eq(proposals.status, statusParam as 'pending' | 'accepted' | 'rejected'),
          ),
    )
    .orderBy(desc(proposals.createdAt))
    .limit(PAGE_SIZE);

  const observationIds = rows
    .map((r) => r.observationId)
    .filter((id): id is string => Boolean(id));

  const evidence = observationIds.length
    ? await db
        .select({
          observationId: journalObservations.id,
          startOffset: journalObservations.startOffset,
          endOffset: journalObservations.endOffset,
          segmentId: journalSegments.id,
          transcript: journalSegments.transcript,
          correctedTranscript: journalSegments.correctedTranscript,
          capturedAt: journalSegments.capturedAt,
          localDate: journalDays.localDate,
        })
        .from(journalObservations)
        .innerJoin(journalSegments, eq(journalSegments.id, journalObservations.segmentId))
        .innerJoin(journalDays, eq(journalDays.id, journalSegments.dayId))
        .where(inArray(journalObservations.id, observationIds))
    : [];

  const byObservation = new Map(evidence.map((e) => [e.observationId, e]));

  return c.json(
    rows.map((row) => {
      const e = row.observationId ? byObservation.get(row.observationId) : undefined;
      if (!e) return { ...row, evidence: null };
      const words = e.correctedTranscript ?? e.transcript;
      return {
        ...row,
        evidence: {
          segmentId: e.segmentId,
          localDate: e.localDate,
          capturedAt: e.capturedAt,
          quote: words.slice(e.startOffset, e.endOffset),
        },
      };
    }),
  );
});

// POST /api/proposals — the extractor offering something.
router.post('/', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateProposalSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const { kind, summary, confidence, payload, observationId, source } = parsed.data;

  const shapeError = checkPayloadMatchesKind(kind, payload);
  if (shapeError) return c.json({ error: shapeError }, 400);

  if (observationId) {
    const [own] = await db
      .select({ id: journalObservations.id })
      .from(journalObservations)
      .where(
        and(
          eq(journalObservations.id, observationId),
          eq(journalObservations.userId, user.id),
        ),
      );
    if (!own) return c.json({ error: 'That observation is not yours' }, 400);
  }

  const [created] = await db
    .insert(proposals)
    .values({
      id: uuidv7(),
      userId: user.id,
      kind,
      summary,
      confidence,
      payload,
      observationId: observationId ?? null,
      source,
    })
    .returning();

  return c.json(created, 201);
});

// POST /api/proposals/:id/accept — say yes, and make the change.
//
// The change is applied HERE rather than by the caller. A queue whose accept only flips a
// status is a queue that lies: it would show a proposal as accepted while nothing happened,
// and the discrepancy would only surface when someone went looking for the task they thought
// they'd created.
router.post('/:id/accept', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const body = await c.req.json().catch(() => ({}));
  const parsed = AcceptProposalSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [proposal] = await db
    .select()
    .from(proposals)
    .where(and(eq(proposals.id, id), eq(proposals.userId, user.id)));

  if (!proposal) return c.json({ error: 'Proposal not found' }, 404);
  // Deciding twice is a double-tap or two devices, not a new intention. Answering 409 rather
  // than applying it again is what stops one accepted commitment becoming two tasks.
  if (proposal.status !== 'pending') {
    return c.json({ error: `That proposal was already ${proposal.status}` }, 409);
  }

  const payload = parsed.data.payload ?? proposal.payload;
  const shapeError = checkPayloadMatchesKind(proposal.kind, payload);
  if (shapeError) return c.json({ error: shapeError }, 400);

  let resultId: string | null = null;

  if (proposal.kind === 'task') {
    const task = TaskProposalPayloadSchema.parse(payload);
    if (task.projectId) {
      const readable = new Set(await accessibleProjectIds(user.id, 'write'));
      if (!readable.has(task.projectId)) {
        return c.json({ error: 'That project is not yours to add to' }, 400);
      }
    }
    const [created] = await db
      .insert(tasks)
      .values({
        id: uuidv7(),
        userId: user.id,
        title: task.title,
        projectId: task.projectId ?? null,
        dueDate: task.dueDate ?? null,
      })
      .returning({ id: tasks.id });
    resultId = created?.id ?? null;
  } else {
    const link = LinkProposalPayloadSchema.parse(payload);
    if (!proposal.observationId) {
      return c.json({ error: 'A link proposal needs an observation to attach to' }, 400);
    }
    const targetError = await checkLinkTarget(user.id, link.target, link.targetId);
    if (targetError) return c.json({ error: targetError }, 400);

    await db
      .update(journalObservations)
      .set(
        link.target === 'project'
          ? { projectId: link.targetId, updatedAt: new Date() }
          : { taskId: link.targetId, updatedAt: new Date() },
      )
      .where(
        and(
          eq(journalObservations.id, proposal.observationId),
          eq(journalObservations.userId, user.id),
        ),
      );
    resultId = link.targetId;
  }

  // Status last. If applying the change threw, the proposal stays pending and can be tried
  // again — the reverse would mark it done with nothing to show for it.
  const [updated] = await db
    .update(proposals)
    .set({
      status: 'accepted',
      payload,
      resultId,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(eq(proposals.id, id))
    .returning();

  return c.json(updated);
});

// POST /api/proposals/:id/reject — say no, and say why.
//
// The row is kept. Deleting it would throw away the only signal anyone has about extraction
// quality, and it's what lets a later extractor be scored against real decisions rather than
// guesses. It also stops the same rejected thing being offered again next week, which is its
// own kind of not-listening.
router.post('/:id/reject', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const body = await c.req.json().catch(() => ({}));
  const parsed = RejectProposalSchema.safeParse(body ?? {});
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [updated] = await db
    .update(proposals)
    .set({
      status: 'rejected',
      rejectionReason: parsed.data.reason ?? null,
      decidedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        eq(proposals.id, id),
        eq(proposals.userId, user.id),
        eq(proposals.status, 'pending'),
      ),
    )
    .returning();

  if (!updated) {
    const [exists] = await db
      .select({ status: proposals.status })
      .from(proposals)
      .where(and(eq(proposals.id, id), eq(proposals.userId, user.id)));
    if (!exists) return c.json({ error: 'Proposal not found' }, 404);
    return c.json({ error: `That proposal was already ${exists.status}` }, 409);
  }

  return c.json(updated);
});

/**
 * The payload has to match the kind, because `payload` is jsonb and the database will happily
 * store a link's shape under a task proposal. That mismatch would sit inert until someone
 * accepted it, at which point it fails in the one place a failure is most expensive.
 */
function checkPayloadMatchesKind(kind: string, payload: unknown): string | null {
  const schema = kind === 'task' ? TaskProposalPayloadSchema : LinkProposalPayloadSchema;
  const result = schema.safeParse(payload);
  return result.success ? null : `payload does not match a ${kind} proposal`;
}

/** A link may only point at something the caller actually has. */
async function checkLinkTarget(
  userId: string,
  target: 'project' | 'task',
  targetId: string,
): Promise<string | null> {
  if (target === 'project') {
    const readable = new Set(await accessibleProjectIds(userId, 'read'));
    return readable.has(targetId) ? null : 'That project is not yours to link';
  }
  const [own] = await db
    .select({ id: tasks.id })
    .from(tasks)
    // Readable, not owned — same reasoning as the project branch above.
    .where(
      and(
        eq(tasks.id, targetId),
        taskAccessCondition(userId, await accessibleProjectIds(userId, 'read')),
      ),
    );
  return own ? null : 'That task is not one you can reach';
}

export default router;
