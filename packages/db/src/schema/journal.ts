/**
 * PERSONAL FOREVER. Your voice journal, and the most personal data in the product.
 *
 * This table must never gain an `organization_id`, and nothing here may be
 * exposed through an org-scoped endpoint. A company adopting Lucidity gets its
 * projects administered; it does not get its people's private data, and that is
 * worth being a schema fact rather than a policy promise. See
 * schema/organizations.ts for the full list and the reasoning.
 */
import {
  pgTable,
  pgEnum,
  uuid,
  varchar,
  text,
  integer,
  doublePrecision,
  date,
  timestamp,
  unique,
  index,
} from 'drizzle-orm/pg-core';

import { users } from './users.js';
import { projects } from './projects.js';
import { tasks } from './tasks.js';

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
    /**
     * A hand-fixed version of the words, written ALONGSIDE the raw transcript and never
     * over it.
     *
     * Whisper is wrong sometimes — names especially, and a journal is mostly names. But
     * `transcript` is what the machine heard, and that stays true even once a person has
     * corrected it: overwriting would make the raw record a lie and destroy the ability to
     * measure how good the STT actually was. Null means nobody has touched it, which is the
     * normal case; readers fall back to `transcript`.
     *
     * Extraction prefers this when present — a corrected name is exactly what makes a
     * mention resolve to a real person.
     */
    correctedTranscript: text('corrected_transcript'),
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

export const journalObservationKindEnum = pgEnum('journal_observation_kind', [
  'activity',
  'mention',
  'commitment',
  'fact',
]);

/**
 * What the extractor read out of a transcript. "Visited Jaquar about the sauna project,
 * quote came back too high, walked back to the office instead of driving" is a mention, a
 * project that already exists, a fact worth keeping, and an activity with no number on it.
 *
 * This table is DERIVED and disposable. It points at the words rather than replacing them:
 * `segmentId` plus `startOffset`/`endOffset` locate the exact span that produced the row,
 * so every proposal downstream can be shown next to its evidence, and re-extracting is a
 * delete-and-rebuild that leaves `journal_segments` untouched. Flattening raw into
 * structured is the one mistake in this milestone that can't be undone later — a year of
 * journals has to stay re-readable by a better model than the one we have now.
 *
 * Links are RESOLVED, never invented. "the sauna project" earns a `projectId` only when it
 * matches a real row; a mention that resolves to nothing keeps its label and leaves the
 * foreign keys null. A diary that can't join to anything is just text — the joins are the
 * whole difference between this and a markdown file. All three are `set null` on delete:
 * losing a project shouldn't delete the observation that you talked about it.
 */
export const journalObservations = pgTable(
  'journal_observations',
  {
    id: uuid('id').primaryKey(),
    segmentId: uuid('segment_id')
      .references(() => journalSegments.id, { onDelete: 'cascade' })
      .notNull(),
    // The journal's owner, denormalised from the segment for the same reason the segment
    // denormalises it from the day: authorisation is one query, not a two-hop join.
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    kind: journalObservationKindEnum('kind').notNull(),
    label: text('label').notNull(),
    // Quantities arrive attached or not at all — "walked 8,201 steps" has both, "went for
    // a walk" has neither. Habits (M2 #61) read these, which is why completions can carry
    // numbers instead of booleans.
    value: doublePrecision('value'),
    unit: varchar('unit', { length: 32 }),
    // When the thing happened, which is NOT when it was said: an 11pm capture describing
    // the morning belongs to the morning. Null when the words don't pin it down.
    occurredAt: timestamp('occurred_at'),
    confidence: doublePrecision('confidence').notNull(),
    // Character range into the segment's transcript. Half-open [start, end).
    startOffset: integer('start_offset').notNull(),
    endOffset: integer('end_offset').notNull(),
    projectId: uuid('project_id').references(() => projects.id, { onDelete: 'set null' }),
    taskId: uuid('task_id').references(() => tasks.id, { onDelete: 'set null' }),
    // The person a `mention` resolved to, when they're someone you're connected to. Named
    // apart from `userId` because that one is the journal's owner and this one is whoever
    // got talked about — conflating them would authorise the wrong person's journal.
    personUserId: uuid('person_user_id').references(() => users.id, {
      onDelete: 'set null',
    }),
    createdAt: timestamp('created_at').defaultNow(),
    updatedAt: timestamp('updated_at').defaultNow(),
  },
  (table) => [
    // Re-extraction deletes by segment before rewriting it.
    index('journal_observations_segment_idx').on(table.segmentId),
    // The review queue and habit reads: everything of one kind for one person, newest first.
    index('journal_observations_user_kind_idx').on(table.userId, table.kind),
    // "what did I say about the sauna project" — the join that justifies the table.
    index('journal_observations_project_idx').on(table.projectId),
  ],
);

/**
 * One row per segment the extractor has finished with — the bookkeeping that makes the
 * batch pass resumable.
 *
 * It has to be its own table rather than a column on `journal_segments`, because that
 * table is immutable by design and an extraction run is not a fact about what you said.
 * And it can't be inferred from `journal_observations` either: a segment that legitimately
 * yields nothing ("mm, testing") would look unextracted forever and be re-run on every
 * sweep, costing a model call each time to produce nothing again.
 *
 * `error` is recorded rather than thrown away. A segment that keeps failing is a signal
 * about the extractor, and silently retrying it forever is how a batch job turns into a
 * bill nobody can explain.
 *
 * `extractorVersion` is what makes re-extraction targetable: bump it and the sweep can
 * pick up everything the old extractor touched without re-reading what's already current.
 */
export const journalSegmentExtractions = pgTable(
  'journal_segment_extractions',
  {
    segmentId: uuid('segment_id')
      .primaryKey()
      .references(() => journalSegments.id, { onDelete: 'cascade' }),
    userId: uuid('user_id')
      .references(() => users.id, { onDelete: 'cascade' })
      .notNull(),
    extractedAt: timestamp('extracted_at').defaultNow().notNull(),
    extractorVersion: varchar('extractor_version', { length: 32 }).notNull(),
    model: varchar('model', { length: 64 }),
    observationCount: integer('observation_count').default(0).notNull(),
    error: text('error'),
  },
  (table) => [
    // The sweep's own query: this user's segments, and which version last read them.
    index('journal_segment_extractions_user_version_idx').on(
      table.userId,
      table.extractorVersion,
    ),
  ],
);
