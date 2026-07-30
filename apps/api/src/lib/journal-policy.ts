/**
 * Pure rules for journal capture, kept out of the route so they can be tested without a
 * database. The route does the loads; everything decidable from the payload alone lives
 * here.
 */

// How far ahead of the server's clock a capture may claim to have happened. A phone with
// a badly set clock is real, and a day's worth of slack absorbs it. Beyond that the
// client is broken in a way worth surfacing rather than silently recording.
export const MAX_CLOCK_SKEW_MS = 24 * 60 * 60 * 1000;

export function isCaptureTimeSane(capturedAt: Date, now: Date): boolean {
  return capturedAt.getTime() <= now.getTime() + MAX_CLOCK_SKEW_MS;
}

/**
 * A capture at a given instant can only belong to the UTC date around it, give or take a
 * day: real UTC offsets run from -12:00 to +14:00, so a local date is never more than one
 * calendar day either side of the instant's UTC date.
 *
 * This is what catches a client filing a July capture under a January day — the phone
 * computes `localDate` itself (correctly, since only it knows its offset), so the server
 * can't recompute it, but it can check the two agree to within the widest offset anyone
 * actually lives at.
 */
export function isLocalDateConsistent(localDate: string, capturedAt: Date): boolean {
  const utcDate = capturedAt.toISOString().slice(0, 10);
  return Math.abs(daysBetweenIsoDates(localDate, utcDate)) <= 1;
}

function daysBetweenIsoDates(a: string, b: string): number {
  const MS_PER_DAY = 24 * 60 * 60 * 1000;
  return Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / MS_PER_DAY);
}

/**
 * An observation's character range has to actually land inside the transcript it claims to
 * quote. Offsets are half-open — `[start, end)` — so `end` may equal the length.
 *
 * This is not defensive tidiness. The whole promise of the review queue is that a proposal
 * can be shown beside the words that produced it, and a model that hallucinates an offset
 * past the end of the text produces a proposal whose evidence renders as empty. An
 * observation nobody can trace back is one nobody should be asked to accept, so it's
 * rejected at the boundary rather than stored and discovered later by a blank quote in the
 * UI.
 *
 * Measured in UTF-16 code units, matching `String.prototype.slice` — which is what will do
 * the quoting — rather than bytes or code points.
 */
export function isOffsetRangeWithin(
  transcript: string,
  startOffset: number,
  endOffset: number,
): boolean {
  return (
    Number.isInteger(startOffset) &&
    Number.isInteger(endOffset) &&
    startOffset >= 0 &&
    endOffset > startOffset &&
    endOffset <= transcript.length
  );
}

export const PREVIEW_MAX_LENGTH = 140;

/**
 * The one-line gist of a day for the timeline list, cut at a word boundary so it doesn't
 * end mid-word. Newlines collapse to spaces — a preview is one line by definition, and a
 * dictation full of paragraph breaks would otherwise render as a ragged block.
 */
export function buildPreview(transcript: string, max = PREVIEW_MAX_LENGTH): string {
  const flat = transcript.replace(/\s+/g, ' ').trim();
  if (flat.length <= max) return flat;

  const cut = flat.slice(0, max);
  const lastSpace = cut.lastIndexOf(' ');
  // A single word longer than the whole budget has no boundary to cut on; take the hard
  // slice rather than returning just an ellipsis.
  return `${lastSpace > 0 ? cut.slice(0, lastSpace) : cut}…`;
}
