import type { ApiClient } from '../client.js';
import {
  buildJournalDigest,
  type JournalDigest,
  type DigestDay,
} from './digest.js';

/**
 * Fetching the journal and reducing it to something a prompt can hold.
 *
 * Deliberately in `packages/runtime` rather than the daemon. Two callers want exactly this —
 * chat memory (#374) and the weekly review (#372) — and a second copy in the daemon is how the
 * two quietly diverge on the one thing that has to be consistent: which words get read, the
 * raw ones or the corrected ones.
 *
 * Never throws. A journal that can't be fetched should make Lucid slightly less informed, not
 * make the chat turn fail — the same reasoning as `loadNotesContext` warning and returning
 * undefined.
 */

export interface LoadJournalContextOptions {
  backend?: {
    days(opts: { limit: number }): Promise<DaySummary[]>;
    day(
      date: string,
    ): Promise<{
      localDate: string;
      segments: {
        capturedAt: Date | string;
        transcript: string;
        correctedTranscript: string | null;
        conflicts?: unknown[];
      }[];
    } | null>;
  };
  /** How many recent days to consider. The digest then decides what actually fits. */
  days?: number;
  /** The question being asked, so relevant older days can outrank merely recent ones. */
  query?: string;
  maxChars?: number;
  /** Earliest local date (YYYY-MM-DD) to read. `days` alone counts days with entries,
   *  which for an occasional journaller can reach back months. */
  since?: string;
  /** See `BuildJournalDigestInput.everyDay`. */
  everyDay?: boolean;
}

interface DaySummary {
  localDate: string;
}

interface DayWithSegments {
  localDate: string;
  segments: {
    capturedAt: string;
    transcript: string;
    correctedTranscript: string | null;
  }[];
}

/** Days fetched per call. A fortnight is enough to answer "how's it going" without turning a
 *  chat turn into fifteen HTTP round trips. */
const DEFAULT_DAYS = 14;

export async function loadJournalContext(
  api: ApiClient,
  options: LoadJournalContextOptions = {},
): Promise<JournalDigest | undefined> {
  const wanted = options.days ?? DEFAULT_DAYS;

  try {
    const summaries = options.backend
      ? await options.backend.days({ limit: wanted })
      : await api.request<DaySummary[]>(`/api/journal/days?limit=${wanted}`);
    if (!Array.isArray(summaries) || summaries.length === 0) return undefined;

    // The list endpoint returns previews, not transcripts — a preview is a one-line gist, and
    // a memory built from gists can't answer anything specific. So each day is fetched in
    // full. Sequential rather than parallel: this runs inside a turn someone is waiting on,
    // and a burst of fourteen requests is a worse neighbour than fourteen quick ones.
    const days: DigestDay[] = [];
    for (const summary of summaries) {
      if (options.since && summary.localDate < options.since) continue;
      try {
        const day = options.backend
          ? await options.backend.day(summary.localDate)
          : await api.request<DayWithSegments>(
              `/api/journal/days/${encodeURIComponent(summary.localDate)}`,
            );
        if (day?.segments?.length) {
          days.push({
            localDate: day.localDate,
            segments: day.segments
              .filter((s) => !('conflicts' in s) || !s.conflicts?.length)
              .map((s) => ({
                ...s,
                capturedAt:
                  typeof s.capturedAt === 'string'
                    ? s.capturedAt
                    : s.capturedAt.toISOString(),
              })),
          });
        }
      } catch {
        // One unreadable day is not worth losing the other thirteen over.
      }
    }

    if (days.length === 0) return undefined;

    const digest = buildJournalDigest({
      days,
      ...(options.query ? { query: options.query } : {}),
      ...(options.maxChars ? { maxChars: options.maxChars } : {}),
      ...(options.everyDay ? { everyDay: true } : {}),
    });

    // Measured, not assumed. A digest that silently drops half the fortnight looks exactly
    // like a model that has got worse at remembering, and this line is the difference between
    // diagnosing that in a minute and in a week.
    if (digest.droppedDays.length > 0) {
      console.error(
        `[journal] context budget: kept ${digest.includedDays.length} day(s), ` +
          `${digest.chars} chars; dropped ${digest.droppedDays.length} (${digest.droppedDays.join(', ')})`,
      );
    }

    if (digest.truncatedDays?.length) {
      console.error(
        `[journal] context budget: cut ${digest.truncatedDays.length} day(s) short (${digest.truncatedDays.join(', ')})`,
      );
    }

    return digest.text ? digest : undefined;
  } catch (err) {
    console.error(
      '[journal] context unavailable; check the connected vault or storage configuration.',
    );
    return undefined;
  }
}
