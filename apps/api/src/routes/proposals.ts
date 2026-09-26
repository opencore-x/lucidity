import { Hono } from 'hono';
import { assertTaskTreeWrite } from '../lib/taskTree.js';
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
  sql,
} from '@lucidity/db';
import {
  CreateProposalSchema,
  AcceptProposalSchema,
  RejectProposalSchema,
  TaskProposalPayloadSchema,
  LinkProposalPayloadSchema,
  MoveProposalPayloadSchema,
  PROPOSAL_MIN_CONFIDENCE,
  taskIdentifier,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import { taskActor, withTaskActor } from '../lib/taskActivity.js';
import {
  journalStorage,
  journalStorageInstalled,
  nonJournalProposal,
} from '../lib/journal-storage.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';
import { allocateTaskNumber } from '../lib/taskNumbers.js';

const router = new Hono();
router.use('*', async (c, next) => {
  const user = await getCurrentUser(c);
  if (
    c.req.method !== 'GET' &&
    (await journalStorage(user.id)).mode !== 'server'
  ) {
    const id = c.req.path.split('/').at(-2);
    if (id && /^[a-f0-9-]{36}$/.test(id)) {
      const [proposal] = await db
        .select()
        .from(proposals)
        .where(and(eq(proposals.id, id), eq(proposals.userId, user.id)));
      if (
        proposal &&
        (proposal.observationId || proposal.source.startsWith('extractor-'))
      )
        return c.json(
          { error: 'Review this Journal suggestion in your personal vault.' },
          426,
        );
    } else {
      const body = await c.req.json().catch(() => null);
      if (
        body?.observationId ||
        String(body?.source ?? '').startsWith('extractor-')
      )
        return c.json(
          { error: 'Journal suggestions belong in the personal vault.' },
          426,
        );
    }
  }
  await next();
});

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
  const privateJournal = (await journalStorage(user.id)).mode !== 'server';

  const statusParam = c.req.query('status') ?? 'pending';
  if (!['pending', 'accepted', 'rejected', 'all'].includes(statusParam)) {
    return c.json(
      { error: 'status must be pending, accepted, rejected or all' },
      400,
    );
  }

  const rows = await db
    .select()
    .from(proposals)
    .where(
      and(
        privateJournal ? nonJournalProposal : undefined,
        statusParam === 'all'
          ? eq(proposals.userId, user.id)
          : and(
              eq(proposals.userId, user.id),
              eq(
                proposals.status,
                statusParam as 'pending' | 'accepted' | 'rejected',
              ),
            ),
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
        .innerJoin(
          journalSegments,
          eq(journalSegments.id, journalObservations.segmentId),
        )
        .innerJoin(journalDays, eq(journalDays.id, journalSegments.dayId))
        .where(inArray(journalObservations.id, observationIds))
    : [];

  const byObservation = new Map(evidence.map((e) => [e.observationId, e]));

  return c.json(
    rows.map((row) => {
      const e = row.observationId
        ? byObservation.get(row.observationId)
        : undefined;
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

  const { kind, summary, confidence, payload, observationId, source } =
    parsed.data;

  const shapeError = checkPayloadMatchesKind(kind, payload);
  if (shapeError) return c.json({ error: shapeError }, 400);

  // A filing guess below the floor isn't offered at all — the task stays in Inbox,
  // where it was sitting harmlessly anyway. Enforced here rather than left to the
  // job that proposes, so it's a fact about the queue instead of a convention one
  // caller can forget. A run of bad guesses teaches people to stop reading the
  // queue, which loses the good ones too.
  if (kind === 'move' && confidence < PROPOSAL_MIN_CONFIDENCE) {
    return c.json(
      {
        error: `A move needs at least ${PROPOSAL_MIN_CONFIDENCE} confidence to be worth asking about`,
      },
      400,
    );
  }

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
    return c.json(
      { error: `That proposal was already ${proposal.status}` },
      409,
    );
  }

  const payload = parsed.data.payload ?? proposal.payload;
  const shapeError = checkPayloadMatchesKind(proposal.kind, payload);
  if (shapeError) return c.json({ error: shapeError }, 400);

  if (
    (proposal.observationId || proposal.source.startsWith('extractor-')) &&
    (await journalStorageInstalled())
  ) {
    if (proposal.kind === 'task') {
      const task = TaskProposalPayloadSchema.parse(payload);
      if (
        task.projectId &&
        !(await accessibleProjectIds(user.id, 'write')).includes(task.projectId)
      )
        return c.json({ error: 'That project is not yours to add to' }, 400);
    } else if (proposal.kind === 'link') {
      const link = LinkProposalPayloadSchema.parse(payload);
      const error = await checkLinkTarget(user.id, link.target, link.targetId);
      if (error) return c.json({ error }, 400);
    } else return c.json({ error: 'Invalid Journal suggestion kind' }, 400);
    try {
      await db.execute(
        sql`select accept_hosted_journal_proposal(${user.id}::uuid, ${id}::uuid, ${JSON.stringify(payload)}::jsonb)`,
      );
    } catch (error) {
      const code =
        (error as { cause?: { code?: string }; code?: string }).cause?.code ??
        (error as { code?: string }).code;
      if (code === 'P0450')
        return c.json(
          { error: 'Review this suggestion in your private Journal.' },
          426,
        );
      if (code === 'P0451')
        return c.json({ error: 'This suggestion has already changed.' }, 409);
      throw error;
    }
    const [updated] = await db
      .select()
      .from(proposals)
      .where(and(eq(proposals.id, id), eq(proposals.userId, user.id)));
    return c.json(updated);
  }

  let resultId: string | null = null;

  if (proposal.kind === 'task') {
    const task = TaskProposalPayloadSchema.parse(payload);
    if (task.projectId) {
      const readable = new Set(await accessibleProjectIds(user.id, 'write'));
      if (!readable.has(task.projectId)) {
        return c.json({ error: 'That project is not yours to add to' }, 400);
      }
    }
    const [created] = await withTaskActor(taskActor(c, user.id), (database) => database
      .insert(tasks)
      .values({
        id: uuidv7(),
        userId: user.id,
        title: task.title,
        projectId: task.projectId ?? null,
        dueDate: task.dueDate ?? null,
      })
      .returning({ id: tasks.id }));
    resultId = created?.id ?? null;
  } else if (proposal.kind === 'move') {
    const move = MoveProposalPayloadSchema.parse(payload);

    // Both ends have to be yours, and checked separately: the task by ownership,
    // the destination by write access, since a shared project you can edit is a
    // legitimate destination and one you can only read is not.
    const [task] = await db
      .select()
      .from(tasks)
      .where(and(eq(tasks.id, move.taskId), eq(tasks.userId, user.id), sql`${tasks.deletedAt} IS NULL`));
    if (!task) return c.json({ error: 'That task is not yours to move' }, 400);

    const writable = new Set(await accessibleProjectIds(user.id, 'write'));
    if (!writable.has(move.projectId)) {
      return c.json(
        { error: 'That project is not yours to move it into' },
        400,
      );
    }

    // Moving renumbers, and the old identifier would be lost the moment it changes,
    // so it's recorded here exactly as the tasks router records it. The common case
    // for this kind is an Inbox task, which has neither a project nor a number and
    // so has nothing to record — the lookup only runs when it came from somewhere.
    const previous = task.previousIdentifiers ?? [];
    let oldIdentifier: string | null = null;
    if (task.projectId && task.taskNumber != null) {
      const [fromProject] = await db
        .select({ key: projects.key })
        .from(projects)
        .where(eq(projects.id, task.projectId));
      oldIdentifier = taskIdentifier(fromProject?.key, task.taskNumber);
    }

    await assertTaskTreeWrite(task.id, user.id);
    const taskNumber = null; // allocated atomically by the transfer trigger
    await withTaskActor(taskActor(c, user.id), (database) => database
      .update(tasks)
      .set({
        projectId: move.projectId,
        taskNumber,
        previousIdentifiers: oldIdentifier
          ? [...previous, oldIdentifier]
          : previous,
      })
      .where(eq(tasks.id, move.taskId)));
    resultId = move.taskId;
  } else {
    const link = LinkProposalPayloadSchema.parse(payload);
    if (!proposal.observationId) {
      return c.json(
        { error: 'A link proposal needs an observation to attach to' },
        400,
      );
    }
    const targetError = await checkLinkTarget(
      user.id,
      link.target,
      link.targetId,
    );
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
function checkPayloadMatchesKind(
  kind: string,
  payload: unknown,
): string | null {
  const schema =
    kind === 'task'
      ? TaskProposalPayloadSchema
      : kind === 'move'
        ? MoveProposalPayloadSchema
        : LinkProposalPayloadSchema;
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
