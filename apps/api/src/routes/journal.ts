import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import {
  journalDays,
  journalSegments,
  journalObservations,
  journalSegmentExtractions,
  projects,
  tasks,
  connections,
  eq,
  and,
  or,
  sql,
  desc,
  asc,
  isNull,
  inArray,
} from '@lucidity/db';
import {
  CreateJournalSegmentSchema,
  CorrectJournalSegmentSchema,
  WriteJournalObservationsSchema,
  LocalDateSchema,
  EXTRACTOR_VERSION,
} from '@lucidity/shared';
import { db } from '../lib/db.js';
import storageRouter from './journalStorage.js';
import { journalStorage } from '../lib/journal-storage.js';
import { getCurrentUser } from '../lib/auth.js';
import { accessibleProjectIds, taskAccessCondition } from '../lib/authz.js';
import {
  JournalSearchQuerySchema,
  journalSearchExcerpt,
} from '../lib/journal-search.js';
import {
  isCaptureTimeSane,
  isLocalDateConsistent,
  isOffsetRangeWithin,
  buildPreview,
} from '../lib/journal-policy.js';

const router = new Hono();
router.route('/storage', storageRouter);
router.use('*', async (c, next) => {
  const user = await getCurrentUser(c);
  if ((await journalStorage(user.id)).mode !== 'server') {
    return c.json(
      {
        error:
          'Journal uses your personal vault. Open it on a connected Apple device.',
        code: 'JOURNAL_PERSONAL_VAULT',
      },
      426,
    );
  }
  await next();
});

/**
 * The journal — what you actually did, captured by speaking.
 *
 * The day is the unit and a capture is a segment: talking four times across a day
 * appends four segments to one day rather than creating four entries, because a day is
 * what gets read back.
 *
 * Transcripts are stored verbatim and never rewritten here. Anything derived from them
 * belongs in its own table so it can be dropped and rebuilt when the extractor improves.
 */

const DAY_PAGE_SIZE = 30;
const MAX_DAY_PAGE_SIZE = 100;

// Search the caller's entire journal, including captures that have not been extracted.
// Corrections replace the raw words, just as they do in the journal UI and context digest.
router.get('/search', async (c) => {
  const user = await getCurrentUser(c);
  const parsed = JournalSearchQuerySchema.safeParse(c.req.query());
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);
  const { q, limit, offset } = parsed.data;
  const transcript = sql<string>`coalesce(${journalSegments.correctedTranscript}, ${journalSegments.transcript})`;
  const rows = await db
    .select({
      segmentId: journalSegments.id,
      localDate: journalDays.localDate,
      timeZone: journalDays.timeZone,
      transcript,
    })
    .from(journalSegments)
    .innerJoin(journalDays, eq(journalDays.id, journalSegments.dayId))
    .where(
      and(
        eq(journalSegments.userId, user.id),
        eq(journalDays.userId, user.id),
        // Literal substring: user input is bound and % / _ are not SQL wildcards.
        sql`strpos(lower(${transcript}), lower(${q})) > 0`,
      ),
    )
    .orderBy(
      desc(journalDays.localDate),
      desc(journalSegments.capturedAt),
      desc(journalSegments.id),
    )
    .limit(limit + 1)
    .offset(offset);

  return c.json({
    matches: rows.slice(0, limit).map(({ transcript: words, ...row }) => ({
      ...row,
      excerpt: journalSearchExcerpt(words, q),
    })),
    nextOffset: rows.length > limit ? offset + limit : null,
  });
});

// POST /api/journal/segments — append one capture to its day.
//
// The id is client-minted and the insert is idempotent on it. That is the whole offline
// story: a segment uploaded through a dying signal, whose response never came back,
// retries with the same id and lands on the same row instead of duplicating a paragraph
// of someone's afternoon.
router.post('/segments', async (c) => {
  const user = await getCurrentUser(c);

  const body = await c.req.json().catch(() => null);
  const parsed = CreateJournalSegmentSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const {
    id,
    localDate,
    timeZone,
    capturedAt,
    transcript,
    durationMs,
    source,
    engine,
  } = parsed.data;

  if (!isCaptureTimeSane(capturedAt, new Date())) {
    return c.json({ error: 'capturedAt is too far in the future' }, 400);
  }
  if (!isLocalDateConsistent(localDate, capturedAt)) {
    return c.json({ error: 'localDate does not match capturedAt' }, 400);
  }

  // Settle the id BEFORE touching journal_days. Doing it the other way round means a
  // rejected capture still leaves an empty day behind it, so a client replaying ids it
  // doesn't own could litter someone's timeline with days they never journalled.
  const [alreadyThere] = await db
    .select()
    .from(journalSegments)
    .where(eq(journalSegments.id, id));

  if (alreadyThere) {
    if (alreadyThere.userId !== user.id) {
      return c.json({ error: 'That segment id is already in use' }, 409);
    }
    // The caller's own upload, replayed — the offline queue retrying through a dead zone.
    return c.json(alreadyThere, 200);
  }

  // Find-or-create the day. `onConflictDoNothing` on the (user, date) unique is what
  // makes two captures racing on a brand new day collapse to one row rather than one of
  // them failing.
  await db
    .insert(journalDays)
    .values({ id: uuidv7(), userId: user.id, localDate, timeZone })
    .onConflictDoNothing({
      target: [journalDays.userId, journalDays.localDate],
    });

  const [day] = await db
    .select()
    .from(journalDays)
    .where(
      and(
        eq(journalDays.userId, user.id),
        eq(journalDays.localDate, localDate),
      ),
    );

  if (!day) return c.json({ error: 'Could not open that day' }, 500);

  const [created] = await db
    .insert(journalSegments)
    .values({
      id,
      dayId: day.id,
      userId: user.id,
      capturedAt,
      transcript,
      durationMs,
      source,
      engine,
    })
    .onConflictDoNothing({ target: journalSegments.id })
    .returning();

  if (created) {
    // A later capture can be the first to mention the zone (the phone crossed a border
    // mid-day), so fill it in rather than leaving the day's zone null forever.
    if (timeZone && !day.timeZone) {
      await db
        .update(journalDays)
        .set({ timeZone, updatedAt: new Date() })
        .where(eq(journalDays.id, day.id));
    } else {
      await db
        .update(journalDays)
        .set({ updatedAt: new Date() })
        .where(eq(journalDays.id, day.id));
    }
    return c.json(created, 201);
  }

  // Nothing inserted despite the pre-check clearing: two uploads of the same id raced.
  // Re-read and settle it the same way.
  const [raced] = await db
    .select()
    .from(journalSegments)
    .where(eq(journalSegments.id, id));

  if (!raced || raced.userId !== user.id) {
    return c.json({ error: 'That segment id is already in use' }, 409);
  }
  return c.json(raced, 200);
});

// GET /api/journal/days?limit=&before=YYYY-MM-DD — the timeline, newest day first.
//
// Summaries only: counts, span and a one-line preview. A month of days is a lot of
// transcript to ship for a list nobody has scrolled into yet.
router.get('/days', async (c) => {
  const user = await getCurrentUser(c);

  const limitParam = Number(c.req.query('limit'));
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, MAX_DAY_PAGE_SIZE)
      : DAY_PAGE_SIZE;

  const before = c.req.query('before');
  if (before !== undefined && !LocalDateSchema.safeParse(before).success) {
    return c.json({ error: 'before must be a date as YYYY-MM-DD' }, 400);
  }

  const rows = await db
    .select({
      id: journalDays.id,
      userId: journalDays.userId,
      localDate: journalDays.localDate,
      timeZone: journalDays.timeZone,
      createdAt: journalDays.createdAt,
      updatedAt: journalDays.updatedAt,
      segmentCount: sql<number>`count(${journalSegments.id})::int`,
      totalDurationMs: sql<number>`coalesce(sum(${journalSegments.durationMs}), 0)::int`,
      // Formatted to ISO in SQL, deliberately. A bare `min(captured_at)` comes back as
      // the raw Postgres rendering ("2026-07-20 07:00:00") because an aggregate bypasses
      // drizzle's column mapping — and `new Date()` reads that space-separated form as
      // LOCAL time, silently shifting every timestamp by the reader's offset. In a
      // feature whose whole point is getting days right, that is the worst possible bug
      // to ship. Typing the fragment `sql<Date>` does not make it a Date.
      firstCapturedAt: sql<
        string | null
      >`to_char(min(${journalSegments.capturedAt}), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      lastCapturedAt: sql<
        string | null
      >`to_char(max(${journalSegments.capturedAt}), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`,
      // The earliest segment's words. A correlated subquery rather than an aggregate
      // because "first by time" isn't something min()/max() can express over text.
      preview: sql<string | null>`(
        select s.transcript from journal_segments s
        where s.day_id = ${journalDays.id}
        order by s.captured_at asc
        limit 1
      )`,
    })
    .from(journalDays)
    .leftJoin(journalSegments, eq(journalSegments.dayId, journalDays.id))
    .where(
      before
        ? and(
            eq(journalDays.userId, user.id),
            sql`${journalDays.localDate} < ${before}`,
          )
        : eq(journalDays.userId, user.id),
    )
    .groupBy(journalDays.id)
    .orderBy(desc(journalDays.localDate))
    .limit(limit);

  return c.json(
    rows.map((r) => ({ ...r, preview: buildPreview(r.preview ?? '') })),
  );
});

// GET /api/journal/days/:date — one day and everything said on it, oldest first.
router.get('/days/:date', async (c) => {
  const user = await getCurrentUser(c);

  const date = c.req.param('date');
  if (!LocalDateSchema.safeParse(date).success) {
    return c.json({ error: 'Expected a date as YYYY-MM-DD' }, 400);
  }

  const [day] = await db
    .select()
    .from(journalDays)
    .where(
      and(eq(journalDays.userId, user.id), eq(journalDays.localDate, date)),
    );

  if (!day) return c.json({ error: 'No journal for that day' }, 404);

  const segments = await db
    .select()
    .from(journalSegments)
    .where(eq(journalSegments.dayId, day.id))
    .orderBy(asc(journalSegments.capturedAt));

  // The words and the claims made about them arrive together. Being able to check an
  // extraction against what was actually said is what makes the review queue trustworthy —
  // otherwise you're accepting proposals on faith. One query for the whole day rather than
  // one per segment; a talkative day is still only a few dozen rows.
  const observations = segments.length
    ? await db
        .select()
        .from(journalObservations)
        .where(
          inArray(
            journalObservations.segmentId,
            segments.map((s) => s.id),
          ),
        )
        .orderBy(asc(journalObservations.startOffset))
    : [];

  const bySegment = new Map<string, typeof observations>();
  for (const o of observations) {
    const list = bySegment.get(o.segmentId);
    if (list) list.push(o);
    else bySegment.set(o.segmentId, [o]);
  }

  return c.json({
    ...day,
    segments: segments.map((s) => ({
      ...s,
      observations: bySegment.get(s.id) ?? [],
    })),
  });
});

// PATCH /api/journal/segments/:id — fix what Whisper misheard.
//
// Writes a SEPARATE field and never touches `transcript`. The raw record is what the machine
// heard, and that stays true after a person corrects it — overwriting would make the raw
// record a lie and destroy any way of measuring how good the STT actually was. Send null to
// clear the correction and fall back to the raw words.
//
// Correcting the words INVALIDATES everything derived from them. Observations carry
// character offsets into the text they were read from, so editing that text leaves every
// stored range pointing at the wrong span — a quote that silently slides by however many
// characters the fix added. So the observations are dropped and the extraction record with
// them, which puts the segment back in the sweep's queue to be read again properly.
//
// This is the milestone's first design call paying off: raw stays raw, structure is
// disposable, and rebuilding it is cheap enough to do on every correction.
router.patch('/segments/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const body = await c.req.json().catch(() => null);
  const parsed = CorrectJournalSegmentSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const [updated] = await db
    .update(journalSegments)
    .set({
      correctedTranscript: parsed.data.correctedTranscript,
      updatedAt: new Date(),
    })
    .where(and(eq(journalSegments.id, id), eq(journalSegments.userId, user.id)))
    .returning();

  if (!updated) return c.json({ error: 'Segment not found' }, 404);

  await db
    .delete(journalObservations)
    .where(eq(journalObservations.segmentId, id));
  await db
    .delete(journalSegmentExtractions)
    .where(eq(journalSegmentExtractions.segmentId, id));

  return c.json({ ...updated, observations: [] });
});

const EXTRACTION_BATCH_SIZE = 25;
const MAX_EXTRACTION_BATCH_SIZE = 100;

// GET /api/journal/segments/unextracted?limit=&extractorVersion= — the sweep's work queue.
//
// Registered BEFORE any `/segments/:id` route: a literal segment and a parameter compete
// for the same shape, and the one declared first wins. `unextracted` would otherwise be
// read as an id.
//
// "Unextracted" means no extraction row AT THIS VERSION, not no observations. A segment
// that legitimately yielded nothing is done, and inferring the queue from the observations
// table would hand it back on every sweep forever. Bumping the version is therefore how a
// re-extraction is ordered — the whole reason the transcripts are kept immutable.
router.get('/segments/unextracted', async (c) => {
  const user = await getCurrentUser(c);

  const limitParam = Number(c.req.query('limit'));
  const limit =
    Number.isFinite(limitParam) && limitParam > 0
      ? Math.min(limitParam, MAX_EXTRACTION_BATCH_SIZE)
      : EXTRACTION_BATCH_SIZE;

  const version = c.req.query('extractorVersion') ?? EXTRACTOR_VERSION;

  const rows = await db
    .select({
      id: journalSegments.id,
      dayId: journalSegments.dayId,
      userId: journalSegments.userId,
      capturedAt: journalSegments.capturedAt,
      // The corrected words when a person has fixed them, otherwise the raw ones. The
      // extractor must read exactly the text the stored offsets will index into, and the
      // UI quotes from the same string — one "effective transcript" everywhere, or a
      // corrected name shifts every span after it.
      transcript: sql<string>`coalesce(${journalSegments.correctedTranscript}, ${journalSegments.transcript})`,
      correctedTranscript: journalSegments.correctedTranscript,
      durationMs: journalSegments.durationMs,
      source: journalSegments.source,
      engine: journalSegments.engine,
      createdAt: journalSegments.createdAt,
      updatedAt: journalSegments.updatedAt,
      localDate: journalDays.localDate,
      timeZone: journalDays.timeZone,
    })
    .from(journalSegments)
    .innerJoin(journalDays, eq(journalDays.id, journalSegments.dayId))
    .leftJoin(
      journalSegmentExtractions,
      and(
        eq(journalSegmentExtractions.segmentId, journalSegments.id),
        eq(journalSegmentExtractions.extractorVersion, version),
      ),
    )
    .where(
      and(
        eq(journalSegments.userId, user.id),
        isNull(journalSegmentExtractions.segmentId),
      ),
    )
    // Oldest first: a day reads in order, and an interrupted sweep resumes where it stopped
    // rather than leaving a hole in the middle of last Tuesday.
    .orderBy(asc(journalSegments.capturedAt))
    .limit(limit);

  return c.json(rows);
});

// PUT /api/journal/segments/:id/observations — the extractor writing back.
//
// PUT, not POST: a pass over a segment REPLACES whatever the last pass thought. That makes
// re-extraction idempotent and is the read side of "raw is immutable, structure is derived".
//
// The links arrive already resolved by the daemon, and every one of them is re-checked
// against the caller here. The daemon is the side that can afford the lookups; the API is
// the side that must not take its word for them, because a resolver bug that stapled
// someone else's project onto your journal would be invisible until it surfaced in your
// weekly review.
router.put('/segments/:id/observations', async (c) => {
  const user = await getCurrentUser(c);
  const segmentId = c.req.param('id');

  const body = await c.req.json().catch(() => null);
  const parsed = WriteJournalObservationsSchema.safeParse(body);
  if (!parsed.success) return c.json({ error: parsed.error.flatten() }, 400);

  const { extractorVersion, model, error, observations } = parsed.data;

  // A failed pass has nothing to say about the transcript, so letting it also carry
  // observations would mean storing half a result and calling it an error.
  if (error && observations.length > 0) {
    return c.json(
      { error: 'A failed pass cannot also report observations' },
      400,
    );
  }

  const [segment] = await db
    .select()
    .from(journalSegments)
    .where(
      and(
        eq(journalSegments.id, segmentId),
        eq(journalSegments.userId, user.id),
      ),
    );

  // Someone else's segment reads as absent rather than forbidden — a 403 would confirm the
  // id exists, and journals are the last thing that should answer questions about
  // themselves to people who don't own them.
  if (!segment) return c.json({ error: 'Segment not found' }, 404);

  // Checked against the same string the extractor was handed — the correction when there is
  // one. Validating against the raw transcript instead would reject perfectly good offsets
  // on any segment someone had fixed.
  const effective = segment.correctedTranscript ?? segment.transcript;
  const strayOffset = observations.find(
    (o) => !isOffsetRangeWithin(effective, o.startOffset, o.endOffset),
  );
  if (strayOffset) {
    return c.json(
      {
        error: `Offsets ${strayOffset.startOffset}–${strayOffset.endOffset} fall outside a transcript of ${effective.length} characters`,
      },
      400,
    );
  }

  const linkError = await checkLinksBelongToUser(user.id, observations);
  if (linkError) return c.json({ error: linkError }, 400);

  // Order matters: replace the observations first and record the pass LAST. A crash in
  // between leaves the segment with no extraction row at this version, so the next sweep
  // simply does it again. The reverse order would mark a segment done while its
  // observations were half-written, and nothing would ever revisit it.
  await db
    .delete(journalObservations)
    .where(eq(journalObservations.segmentId, segmentId));

  if (observations.length > 0) {
    await db.insert(journalObservations).values(
      observations.map((o) => ({
        id: uuidv7(),
        segmentId,
        userId: user.id,
        kind: o.kind,
        label: o.label,
        value: o.value ?? null,
        unit: o.unit ?? null,
        occurredAt: o.occurredAt ?? null,
        confidence: o.confidence,
        startOffset: o.startOffset,
        endOffset: o.endOffset,
        projectId: o.projectId ?? null,
        taskId: o.taskId ?? null,
        personUserId: o.personUserId ?? null,
      })),
    );
  }

  await db
    .insert(journalSegmentExtractions)
    .values({
      segmentId,
      userId: user.id,
      extractedAt: new Date(),
      extractorVersion,
      model,
      observationCount: observations.length,
      error: error ?? null,
    })
    .onConflictDoUpdate({
      target: journalSegmentExtractions.segmentId,
      set: {
        extractedAt: new Date(),
        extractorVersion,
        model,
        observationCount: observations.length,
        error: error ?? null,
      },
    });

  const written = await db
    .select()
    .from(journalObservations)
    .where(eq(journalObservations.segmentId, segmentId))
    .orderBy(asc(journalObservations.startOffset));

  return c.json({ segmentId, observations: written });
});

/**
 * Every foreign key an extractor proposed, re-checked against the caller. Returns a message
 * on the first thing that isn't theirs, or null when everything is.
 *
 * One query per table rather than per observation — a talkative day is a lot of rows, and
 * this runs inside a write the daemon is waiting on.
 */
async function checkLinksBelongToUser(
  userId: string,
  observations: {
    projectId?: string | null;
    taskId?: string | null;
    personUserId?: string | null;
  }[],
): Promise<string | null> {
  const distinct = (key: 'projectId' | 'taskId' | 'personUserId') => [
    ...new Set(
      observations.map((o) => o[key]).filter((v): v is string => Boolean(v)),
    ),
  ];

  const projectIds = distinct('projectId');
  if (projectIds.length > 0) {
    // Readable, not owned. The catalogue the extractor is offered comes from
    // `GET /api/projects`, which is read-scoped — checking ownership here instead would
    // silently refuse every link to a project that was shared with you, and the failure
    // would look like the extractor being bad at its job.
    const readable = new Set(await accessibleProjectIds(userId, 'read'));
    const missing = projectIds.find((id) => !readable.has(id));
    if (missing) return `Project ${missing} is not yours to link`;
  }

  const taskIds = distinct('taskId');
  if (taskIds.length > 0) {
    const owned = await db
      .select({ id: tasks.id })
      .from(tasks)
      // Anything you can read, matching the project check above. Owner-only here
      // meant a shared project was linkable but a task inside it wasn't, and the
      // error said "not yours to link", which was actively misleading.
      .where(
        and(
          taskAccessCondition(
            userId,
            await accessibleProjectIds(userId, 'read'),
          ),
          inArray(tasks.id, taskIds),
        ),
      );
    const missing = taskIds.find((id) => !owned.some((t) => t.id === id));
    if (missing) return `Task ${missing} is not one you can reach`;
  }

  const personIds = distinct('personUserId');
  if (personIds.length > 0) {
    // A connection row is directional but what it grants is symmetric, so both columns have
    // to be tested — checking only `requesterId = me` silently misses half of anyone's
    // connections, and the mentions it drops would be exactly the people who added you.
    const linked = await db
      .select({
        requesterId: connections.requesterId,
        addresseeId: connections.addresseeId,
      })
      .from(connections)
      .where(
        and(
          eq(connections.status, 'accepted'),
          or(
            and(
              eq(connections.requesterId, userId),
              inArray(connections.addresseeId, personIds),
            ),
            and(
              eq(connections.addresseeId, userId),
              inArray(connections.requesterId, personIds),
            ),
          ),
        ),
      );
    const reachable = new Set(
      linked
        .flatMap((row) => [row.requesterId, row.addresseeId])
        .filter((id) => id !== userId),
    );
    const missing = personIds.find((id) => !reachable.has(id));
    // Mentioning someone you aren't connected to is normal — the label keeps the name and
    // the link stays null. What isn't allowed is asserting the link anyway.
    if (missing)
      return `You are not connected to ${missing}, so a mention cannot link to them`;
  }

  return null;
}

// DELETE /api/journal/segments/:id — drop one capture. People misfire the mic, and a
// journal you can't correct is one you stop trusting.
//
// Deleting the last capture takes the day with it. An empty day is not a record that you
// journalled — it's a ghost row in the timeline, which is exactly what someone deleting a
// misfire was trying to get rid of.
router.delete('/segments/:id', async (c) => {
  const user = await getCurrentUser(c);
  const id = c.req.param('id');

  const [deleted] = await db
    .delete(journalSegments)
    .where(and(eq(journalSegments.id, id), eq(journalSegments.userId, user.id)))
    .returning();

  if (!deleted) return c.json({ error: 'Segment not found' }, 404);

  const [remaining] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(journalSegments)
    .where(eq(journalSegments.dayId, deleted.dayId));

  if (remaining && remaining.n === 0) {
    await db.delete(journalDays).where(eq(journalDays.id, deleted.dayId));
  }

  return c.json({ ok: true });
});

export default router;
