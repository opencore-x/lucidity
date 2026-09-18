import { z } from 'zod';
import {
  JOURNAL_SOURCES,
  JOURNAL_OBSERVATION_KINDS,
  OBSERVATION_LABEL_MAX_LENGTH,
  TRANSCRIPT_MAX_LENGTH,
  isValidLocalDate,
} from '../constants.js';

export const LocalDateSchema = z
  .string()
  .refine(isValidLocalDate, {
    message: 'Expected a real calendar date as YYYY-MM-DD',
  });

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
  correctedTranscript: z.string().nullable(),
  durationMs: z.number().nullable(),
  source: z.enum(JOURNAL_SOURCES),
  engine: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

/**
 * A hand-typed correction to what Whisper heard.
 *
 * Sent as `null` to clear it and fall back to the raw transcript — which is why this is
 * `nullable()` rather than optional: an absent key and an explicit null have to mean
 * different things, or "undo my correction" becomes impossible to express.
 */
export const CorrectJournalSegmentSchema = z.object({
  correctedTranscript: z
    .string()
    .max(TRANSCRIPT_MAX_LENGTH, {
      message: `A correction cannot exceed ${TRANSCRIPT_MAX_LENGTH} characters`,
    })
    .transform((s) => s.trim())
    .refine((s) => s.length > 0, {
      message: 'A correction cannot be empty — send null to clear it',
    })
    .nullable(),
});

export const JournalDaySchema = z.object({
  id: z.uuidv7(),
  userId: z.uuidv7(),
  localDate: LocalDateSchema,
  timeZone: z.string().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

export const JournalObservationSchema = z.object({
  id: z.uuidv7(),
  segmentId: z.uuidv7(),
  userId: z.uuidv7(),
  kind: z.enum(JOURNAL_OBSERVATION_KINDS),
  label: z.string(),
  value: z.number().nullable(),
  unit: z.string().nullable(),
  occurredAt: z.coerce.date().nullable(),
  confidence: z.number(),
  startOffset: z.number(),
  endOffset: z.number(),
  projectId: z.uuidv7().nullable(),
  taskId: z.uuidv7().nullable(),
  personUserId: z.uuidv7().nullable(),
  createdAt: z.coerce.date(),
  updatedAt: z.coerce.date(),
});

/**
 * A segment with whatever the extractor read out of it, so the words and the claims made
 * about them arrive together. Being able to check an extraction against what was actually
 * said is what makes the review queue trustworthy — otherwise you're accepting proposals on
 * faith.
 */
export const JournalSegmentWithObservationsSchema = JournalSegmentSchema.extend(
  {
    observations: z.array(JournalObservationSchema),
    revisions: z.array(z.string()).optional(),
    conflicts: z
      .array(z.object({ revision: z.string(), text: z.string() }))
      .optional(),
  },
);

export const JournalDayWithSegmentsSchema = JournalDaySchema.extend({
  segments: z.array(JournalSegmentWithObservationsSchema),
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

/**
 * One thing the extractor read out of a span of transcript.
 *
 * The offsets are not decoration — they're what lets the review queue (#370) show a
 * proposal next to the words behind it. An observation nobody can trace back is one nobody
 * should be asked to accept, so `startOffset`/`endOffset` are required even when the model
 * would rather summarise the whole segment.
 */
export const ExtractedObservationSchema = z
  .object({
    kind: z.enum(JOURNAL_OBSERVATION_KINDS),
    label: z.string().trim().min(1).max(OBSERVATION_LABEL_MAX_LENGTH),
    value: z.number().finite().optional(),
    unit: z.string().trim().max(32).optional(),
    occurredAt: z.coerce.date().optional(),
    confidence: z.number().min(0).max(1),
    startOffset: z.number().int().nonnegative(),
    endOffset: z.number().int().positive(),
  })
  .refine((o) => o.endOffset > o.startOffset, {
    message: 'endOffset must be greater than startOffset',
    path: ['endOffset'],
  })
  // A bare number is meaningless downstream — "8201" could be steps, seconds or rupees,
  // and habits read these to build quantified goals. Reject the pair being half-supplied
  // rather than storing a number nobody can interpret.
  .refine((o) => (o.value === undefined) === (o.unit === undefined), {
    message: 'value and unit go together — supply both or neither',
    path: ['unit'],
  });

/**
 * What the daemon writes back after a pass over one segment.
 *
 * Links arrive resolved: the daemon does the matching against real projects, tasks and
 * connections, because it is the side that can afford the lookups. The API's job is to
 * check they belong to the caller — a resolver bug must not be able to staple someone
 * else's project onto your journal.
 *
 * An empty `observations` array is a legitimate, meaningful result: it records that the
 * segment was read and had nothing in it, which is what stops the sweep re-reading "mm,
 * testing" on every run for the rest of time.
 */
export const WriteJournalObservationsSchema = z.object({
  extractorVersion: z.string().min(1).max(32),
  model: z.string().max(64).optional(),
  /**
   * Why this pass produced nothing, when it failed rather than found nothing.
   *
   * Recording it still marks the segment done at this version, which looks wrong and
   * isn't: a segment that fails is usually going to fail again — a transcript the model
   * chokes on doesn't heal — and an automatic retry is how a nightly batch job turns into
   * a bill nobody can explain. The error is visible instead, and bumping
   * `extractorVersion` is the deliberate way to make it try again.
   */
  error: z.string().max(500).optional(),
  observations: z.array(
    ExtractedObservationSchema.safeExtend({
      projectId: z.uuidv7().nullish(),
      taskId: z.uuidv7().nullish(),
      personUserId: z.uuidv7().nullish(),
    }),
  ),
});
