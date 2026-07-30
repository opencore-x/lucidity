import test from 'node:test';
import assert from 'node:assert/strict';
import { BioSchema } from './user.js';
import { normalizeBio, BIO_MAX_LENGTH } from '../constants.js';

test('blank in every form means "no bio", not an empty string', () => {
  // The whole reason this normalises: a stored '' renders as a blank line under the
  // handle and reads as a layout bug, and it makes "cleared" and "never set" two
  // states the UI then has to tell apart for no reason.
  for (const blank of ['', '   ', '\n', ' \t \n ']) {
    assert.equal(normalizeBio(blank), null, `${JSON.stringify(blank)} should be null`);
    assert.equal(BioSchema.parse(blank), null);
  }
});

test('internal whitespace is collapsed', () => {
  // A bio pasted out of a document arrives with newlines. Left alone it would push the
  // @handle and the action row down the header on every profile that has one.
  assert.equal(
    BioSchema.parse('  Designer  ·\n building   calm software  '),
    'Designer · building calm software',
  );
});

test('length is judged after collapsing, not before', () => {
  // Padding a legal bio must not push it over — the user typed 80 visible characters.
  const exact = 'y'.repeat(BIO_MAX_LENGTH);
  assert.equal(BioSchema.parse(`   ${exact}   `), exact);
  assert.equal(BioSchema.safeParse('x'.repeat(BIO_MAX_LENGTH + 1)).success, false);
});

test('an oversized payload is rejected before the collapse regex sees it', () => {
  // The pre-cap exists so a megabyte of whitespace isn't normalised first. It must
  // still fail, and with the same message — a distinct one would leak that there are
  // two checks.
  const huge = BioSchema.safeParse('a'.repeat(BIO_MAX_LENGTH * 10 + 1));
  assert.equal(huge.success, false);
  assert.match(huge.error!.issues[0]!.message, /80 characters or fewer/);
});
