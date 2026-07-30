import { Hono } from 'hono';
import { uuidv7 } from 'uuidv7';
import { journalDays, journalSegments, eq, and, sql, desc, asc } from '@lucidity/db';
import { CreateJournalSegmentSchema, LocalDateSchema } from '@lucidity/shared';
import { db } from '../lib/db.js';
import { getCurrentUser } from '../lib/auth.js';
import {
  isCaptureTimeSane,
  isLocalDateConsistent,
  buildPreview,
} from '../lib/journal-policy.js';

const router = new Hono();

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

  const { id, localDate, timeZone, capturedAt, transcript, durationMs, source, engine } =
    parsed.data;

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
    .onConflictDoNothing({ target: [journalDays.userId, journalDays.localDate] });

  const [day] = await db
    .select()
    .from(journalDays)
    .where(and(eq(journalDays.userId, user.id), eq(journalDays.localDate, localDate)));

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
  const [raced] = await db.select().from(journalSegments).where(eq(journalSegments.id, id));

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

  return c.json(rows.map((r) => ({ ...r, preview: buildPreview(r.preview ?? '') })));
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
    .where(and(eq(journalDays.userId, user.id), eq(journalDays.localDate, date)));

  if (!day) return c.json({ error: 'No journal for that day' }, 404);

  const segments = await db
    .select()
    .from(journalSegments)
    .where(eq(journalSegments.dayId, day.id))
    .orderBy(asc(journalSegments.capturedAt));

  return c.json({ ...day, segments });
});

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
