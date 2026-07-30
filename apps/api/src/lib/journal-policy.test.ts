import test from 'node:test';
import assert from 'node:assert/strict';
import {
  isCaptureTimeSane,
  isLocalDateConsistent,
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
