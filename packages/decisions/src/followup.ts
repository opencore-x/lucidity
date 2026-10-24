import { Temporal } from '@js-temporal/polyfill';
import type { LucidSource } from '@lucidity/shared';
import { captureDates } from './capture.js';

export interface FollowupReference {
  source: LucidSource;
  userId: string;
  name: string;
  handle: string | null;
}

/** Detect an explicit request, never a reminder mentioned in unrelated discussion. */
export function followupIntent(
  instruction: string,
): 'reminder' | 'draft' | null {
  const words = instruction
    .replace(/^\s*(?:hey\s+)?@lucid\s*/i, '')
    .replace(/^(?:please\s+|(?:can|could|would|will) you\s+)+/i, '');
  if (/^(?:remind me\b|follow[ -]up\b|if\b[\s\S]*\bremind me\b)/i.test(words))
    return 'reminder';
  if (/^(?:draft|write|prepare|send)\b[\s\S]*\bfollow[ -]up\b/i.test(words))
    return 'draft';
  return null;
}

/** Resolve only supplied, permission-checked sources. Ambiguous people need a choice. */
export function followupReference(
  instruction: string,
  own: FollowupReference,
  history: FollowupReference[],
): FollowupReference | null {
  const words = instruction.toLowerCase().replace(/[’]/g, "'");
  if (
    !/\b(?:(?:about|of|on) (?:this|that)|(?:this|that|last|latest) (?:message|comment))\b/.test(
      words,
    )
  )
    return own;
  if (
    /\b(?:his|her|their|your) (?:last|latest) (?:message|comment)\b/.test(words)
  )
    return null;
  let candidates = /\bmy (?:last|latest) (?:message|comment)\b/.test(words)
    ? history.filter((item) => item.userId === own.userId)
    : history;
  if (/'s (?:last|latest) (?:message|comment)/.test(words)) {
    const named = history.filter((item) =>
      [item.name, item.name.split(/\s+/)[0]!, item.handle]
        .filter(Boolean)
        .some((name) => {
          const escaped = name!
            .toLowerCase()
            .replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
          return new RegExp(
            `(?:^|[^\\p{L}\\p{N}_])@?${escaped}'s (?:last|latest) (?:message|comment)`,
            'u',
          ).test(words);
        }),
    );
    if (new Set(named.map((item) => item.userId)).size !== 1) return null;
    candidates = named;
  }
  return candidates.at(-1) ?? null;
}

/** Reject both skipped and repeated wall-clock times instead of guessing a DST offset. */
export function followupInstant(
  localDate: string,
  localTime: string,
  timeZone: string,
): string | null {
  try {
    return Temporal.PlainDateTime.from(`${localDate}T${localTime}:00`, {
      overflow: 'reject',
    })
      .toZonedDateTime(timeZone, { disambiguation: 'reject' })
      .toInstant()
      .toString();
  } catch {
    return null;
  }
}

export function followupTime(
  instruction: string,
  capturedAt: string,
  timeZone?: string,
): string | null {
  if (!timeZone) return null;
  // A duration is elapsed time, even when the local clock crosses a DST transition.
  const relative = /\bin (\d+) (minutes?|hours?)\b/gi;
  const durations = [...instruction.matchAll(relative)];
  if (
    durations.length === 1 &&
    !/\b(?:tomorrow|today|at|before|after|every|each|daily|weekly)\b/i.test(
      instruction,
    )
  ) {
    const count = Number(durations[0]![1]);
    if (count > 0 && count <= 24 * 60) {
      try {
        const reference =
          Temporal.Instant.from(capturedAt).toZonedDateTimeISO(timeZone);
        return reference
          .toInstant()
          .add(
            durations[0]![2]!.toLowerCase().startsWith('hour')
              ? { hours: count }
              : { minutes: count },
          )
          .toString();
      } catch {
        return null;
      }
    }
  }
  const dates = captureDates(instruction, capturedAt, timeZone);
  if (dates.notices.length || dates.candidates.length !== 1) return null;
  const candidate = dates.candidates[0]!;
  // "Afternoon" and date-only phrases need a clock time, not a quiet default.
  if (
    candidate.precision !== 'time' ||
    /\b(?:morning|afternoon|evening|tonight|sometime|later)\b/i.test(
      candidate.text,
    )
  )
    return null;
  return candidate.dueDate;
}
