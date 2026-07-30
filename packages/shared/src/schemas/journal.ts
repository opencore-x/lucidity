import { z } from 'zod';
import { JOURNAL_SOURCES, TRANSCRIPT_MAX_LENGTH, isValidLocalDate } from '../constants.js';

export const LocalDateSchema = z
  .string()
  .refine(isValidLocalDate, { message: 'Expected a real calendar date as YYYY-MM-DD' });

/**
 * Trimmed at the ends but otherwise untouched — no whitespace collapsing, unlike a bio.
 * This is a verbatim record of what someone said, and the paragraph breaks a long
 * dictation produces are part of it.
 *
 * Capped before the emptiness check so an over-long payload is rejected on its own terms
 * rather than as "empty".
 */
export const TranscriptSchema = z
  .string()
  .max(TRANSCRIPT_MAX_LENGTH, {
    message: `A single capture cannot exceed ${TRANSCRIPT_MAX_LENGTH} characters`,
  })
  .transform((s) => s.trim())
  .refine((s) => s.length > 0, { message: 'A capture cannot be empty' });

export const CreateJournalSegmentSchema = z.object({
  // Client-minted UUIDv7. Not optional the way a task's is: the offline queue depends on
  // it, because retrying an upload whose response was lost has to land on the same row
  // rather than append the same paragraph twice.
  id: z.uuidv7(),
  localDate: LocalDateSchema,
  // IANA zone, descriptive only — recorded so a day captured while travelling can be
  // reconstructed. Not trusted to derive `localDate`; the phone already did that.
  timeZone: z.string().max(64).optional(),
  capturedAt: z.coerce.date(),
  transcript: TranscriptSchema,
  durationMs: z.number().int().nonnegative().optional(),
  source: z.enum(JOURNAL_SOURCES).default('voice'),
  engine: z.string().max(50).optional(),
});

export const JournalSegmentSchema = z.object({
  id: z.uuidv7(),
  dayId: z.uuidv7(),
  userId: z.uuidv7(),
  capturedAt: z.coerce.date(),
  transcript: z.string(),
  durationMs: z.number().nullable(),
  source: z.enum(JOURNAL_SOURCES),
  engine: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const JournalDaySchema = z.object({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  localDate: LocalDateSchema,
  timeZone: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const JournalDayWithSegmentsSchema = JournalDaySchema.extend({
  segments: z.array(JournalSegmentSchema),
});

/**
 * List row. Carries enough to render a day without shipping every transcript — the
 * timeline shows when you spoke and roughly what about, and only opens the words when
 * you tap in.
 */
export const JournalDaySummarySchema = JournalDaySchema.extend({
  segmentCount: z.number(),
  totalDurationMs: z.number(),
  firstCapturedAt: z.coerce.date().nullable(),
  lastCapturedAt: z.coerce.date().nullable(),
  preview: z.string(),
});
