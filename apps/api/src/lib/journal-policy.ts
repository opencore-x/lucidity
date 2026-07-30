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
