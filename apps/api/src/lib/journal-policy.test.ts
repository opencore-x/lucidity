import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCaptureTimeSane,
  isLocalDateConsistent,
  isOffsetRangeWithin,
  buildPreview,
  MAX_CLOCK_SKEW_MS,
  PREVIEW_MAX_LENGTH,
} from './journal-policy.js';

const NOW = new Date('2026-07-30T12:00:00Z');

// The ordinary case: a capture that just happened.
test('capture time: now is sane', () => {
  assert.equal(isCaptureTimeSane(NOW, NOW), true);
});

// Backfilling an old day is legitimate — no lower bound at all.
test('capture time: the distant past is allowed', () => {
  assert.equal(isCaptureTimeSane(new Date('2019-01-01T00:00:00Z'), NOW), true);
});

// A phone whose clock is a few hours ahead still gets its journal recorded.
test('capture time: within the skew window is sane', () => {
  const ahead = new Date(NOW.getTime() + MAX_CLOCK_SKEW_MS - 1000);
  assert.equal(isCaptureTimeSane(ahead, NOW), true);
});

// Past the window the client is broken; better to surface it than record a wrong instant.
test('capture time: beyond the skew window is rejected', () => {
  const wayAhead = new Date(NOW.getTime() + MAX_CLOCK_SKEW_MS + 1000);
  assert.equal(isCaptureTimeSane(wayAhead, NOW), false);
});

// Same date as the instant's UTC date — the common case for most of the world.
test('local date: matching the UTC date is consistent', () => {
  assert.equal(isLocalDateConsistent('2026-07-30', NOW), true);
});

// 1am in Asia/Kolkata on the 31st is 19:30 UTC on the 30th. This is the exact case that
// makes deriving the date server-side wrong, so it must be accepted.
test('local date: a day ahead of the UTC date is consistent', () => {
  assert.equal(isLocalDateConsistent('2026-07-31', new Date('2026-07-30T19:30:00Z')), true);
});

// 8pm in Honolulu on the 30th is 06:00 UTC on the 31st — the mirror image.
test('local date: a day behind the UTC date is consistent', () => {
  assert.equal(isLocalDateConsistent('2026-07-30', new Date('2026-07-31T06:00:00Z')), true);
});

// Nobody lives at UTC-48. A July capture filed under January is a broken client.
test('local date: more than a day apart is rejected', () => {
  assert.equal(isLocalDateConsistent('2026-01-15', NOW), false);
});

test('local date: two days out is rejected', () => {
  assert.equal(isLocalDateConsistent('2026-08-01', NOW), false);
});

// Short transcripts pass through untouched.
test('preview: a short transcript is returned whole', () => {
  assert.equal(buildPreview('Visited Jaquar today.'), 'Visited Jaquar today.');
});

// A preview is one line — dictation paragraph breaks collapse.
test('preview: newlines collapse to single spaces', () => {
  assert.equal(buildPreview('Visited Jaquar.\n\n  Quote was high.'), 'Visited Jaquar. Quote was high.');
});

// Long transcripts cut at a word boundary, never mid-word.
test('preview: long text cuts on a word boundary', () => {
  const preview = buildPreview('a'.repeat(50) + ' ' + 'b'.repeat(200));
  assert.equal(preview, 'a'.repeat(50) + '…');
  assert.ok(preview.length <= PREVIEW_MAX_LENGTH + 1);
});

// A single unbroken word longer than the budget has no boundary — take the hard slice
// rather than degenerating to a bare ellipsis.
test('preview: one giant word is hard-sliced', () => {
  const preview = buildPreview('x'.repeat(500));
  assert.equal(preview, 'x'.repeat(PREVIEW_MAX_LENGTH) + '…');
});

// Offsets are what make an observation checkable against the words behind it. A range that
// doesn't land inside the transcript produces a proposal whose evidence renders blank.
const SPAN = 'Visited Jaquar about the sauna project.';

test('offsets: a range inside the transcript is accepted', () => {
  assert.equal(isOffsetRangeWithin(SPAN, 8, 14), true);
  assert.equal(SPAN.slice(8, 14), 'Jaquar');
});

// Half-open: end may equal the length, which is how a trailing span is expressed.
test('offsets: end may equal the transcript length', () => {
  assert.equal(isOffsetRangeWithin(SPAN, 0, SPAN.length), true);
});

test('offsets: a range running past the end is rejected', () => {
  assert.equal(isOffsetRangeWithin(SPAN, 0, SPAN.length + 1), false);
});

// The empty range is the shape a model produces when it wants to comment on the segment as
// a whole rather than quote it. There's nothing to show, so it isn't evidence.
test('offsets: an empty or inverted range is rejected', () => {
  assert.equal(isOffsetRangeWithin(SPAN, 5, 5), false);
  assert.equal(isOffsetRangeWithin(SPAN, 14, 8), false);
});

test('offsets: a negative start is rejected', () => {
  assert.equal(isOffsetRangeWithin(SPAN, -1, 6), false);
});

// Zod already types these as ints, but this is the last gate before a slice() and a
// fractional offset silently truncates rather than failing.
test('offsets: non-integers are rejected', () => {
  assert.equal(isOffsetRangeWithin(SPAN, 0.5, 6), false);
  assert.equal(isOffsetRangeWithin(SPAN, 0, 6.5), false);
  assert.equal(isOffsetRangeWithin(SPAN, 0, Number.NaN), false);
});

// An emoji is one code point but TWO UTF-16 units, and `.length` and `slice()` both count
// the latter. A model that hands back code-point offsets would land short by one per emoji,
// so pin the convention: 13 visible characters, length 14.
test('offsets: measured in UTF-16 units, matching slice()', () => {
  const withEmoji = 'walked 🚶 home';
  assert.equal([...withEmoji].length, 13);
  assert.equal(withEmoji.length, 14);
  assert.equal(isOffsetRangeWithin(withEmoji, 0, 14), true);
  assert.equal(isOffsetRangeWithin(withEmoji, 0, 15), false);
  // Slicing on the boundary the validator accepts gives back the whole string.
  assert.equal(withEmoji.slice(0, 14), withEmoji);
});
