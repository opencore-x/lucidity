import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  date,
  timestamp,
  unique,
  index,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';

export const journalSourceEnum = pgEnum('journal_source', ['voice', 'typed']);

/**
 * One row per user per LOCAL calendar date — the unit a person thinks in ("what did I
 * do Tuesday"), which is why the day is a real row and not a `date_trunc` over segments.
 *
 * `localDate` is supplied by the client and stored as a bare `date` with no timezone,
 * deliberately. Deriving it server-side from a UTC instant is wrong at the edges: a
 * capture at 1am in Asia/Kolkata is 19:30 UTC the *previous* day, so a UTC-derived date
 * files a late-night thought under the wrong day — the one case where the person is most
 * certain which day they meant. The phone knows its own offset; the server does not.
 *
 * `timeZone` records the IANA zone the phone was in, so a day recorded while travelling
 * can still be reconstructed later. It is descriptive, not authoritative.
 */
export const journalDays = pgTable(
  'journal_days',
  {
    id: uuid('id').primaryKey(),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    localDate: date('local_date').notNull(),
    timeZone: varchar('time_zone', { length: 64 }),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // Find-or-create on every append leans on this, and it's what makes a concurrent
    // double-upload for a new day collapse to one row instead of two.
    unique('journal_days_user_date_unique').on(table.userId, table.localDate),
    index('journal_days_user_date_idx').on(table.userId, table.localDate),
  ],
);

/**
 * One capture. Speaking four times across a day appends four segments to one day rather
 * than creating four entries, because the day is what gets read back.
 *
 * `transcript` is verbatim and never rewritten — no cleanup, no summarisation on the
 * write path. Everything derived from it (activities, mentions, habit signals) lives in
 * its own table and can be dropped and rebuilt when the extractor improves. Flattening
 * raw into structured is the one mistake here that can't be undone later.
 *
 * The id is minted by the CLIENT, which is what makes the offline queue safe: a segment
 * that was uploaded but whose response was lost to a dead zone retries with the same id
 * and collapses onto the existing row instead of duplicating a paragraph of someone's day.
 */
export const journalSegments = pgTable(
  'journal_segments',
  {
    id: uuid('id').primaryKey(),
    dayId: uuid('day_id')
      .references(() => journalDays.id, { onDelete: 'cascade' })
      .notNull(),
    // Denormalised from the day so authorisation and the extraction sweep are one query
    // rather than a join on every segment.
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    capturedAt: timestamp('captured_at').notNull(),
    transcript: text('transcript').notNull(),
    durationMs: integer('duration_ms'),
    source: journalSourceEnum('source').default('voice').notNull(),
    // Which STT engine produced this ('whisper-small', 'apple', …). Kept because a
    // transcript's quality is not a property of the words — when re-reading a garbled
    // day, the engine is the first thing worth knowing.
    engine: varchar('engine', { length: 50 }),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // Reading a day: every segment for it, oldest first.
    index('journal_segments_day_captured_idx').on(table.dayId, table.capturedAt),
    index('journal_segments_user_idx').on(table.userId),
  ],
);
