import test, { describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseRequest, type ProjectHint } from './parseRequest';

const PROJECTS: ProjectHint[] = [
  { id: 'p-k32c', name: 'K32C Panel', key: 'K32C' },
  { id: 'p-polaroid', name: 'Polaroid', key: 'POLA' },
  { id: 'p-open', name: 'opensociety', key: 'OPEN' },
];

/** A Wednesday, so "by Friday" has an unambiguous answer two days out. */
const WEDNESDAY = new Date(2026, 7, 12, 14, 30);

/**
 * LOCAL calendar date. `toISOString()` would be wrong here: the parser returns local
 * midnight, and in any timezone east of UTC that converts back to the previous day —
 * so every assertion below would be off by one for a reason that has nothing to do
 * with the code under test.
 */
const iso = (d: Date | null) =>
  d
    ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(
        d.getDate(),
      ).padStart(2, '0')}`
    : null;

describe('parseRequest', () => {
  test('the sentence this feature exists for', () => {
    const r = parseRequest('I need 4 LED bulbs for K32C by Friday', PROJECTS, WEDNESDAY);
    assert.equal(r.title, 'LED bulbs');
    assert.equal(r.quantity, 4);
    assert.equal(r.forProjectId, 'p-k32c');
    assert.equal(iso(r.neededBy), '2026-08-14');
  });

  test('a bare request keeps everything in the title', () => {
    const r = parseRequest('a new label printer', PROJECTS, WEDNESDAY);
    assert.equal(r.title, 'New label printer');
    assert.equal(r.quantity, 1);
    assert.equal(r.forProjectId, null);
    assert.equal(r.neededBy, null);
  });

  test('spelled-out digits inside a project code still match', () => {
    // Our on-device recogniser produces both forms depending on how it was said,
    // and this is the single most valuable normalisation in the parser.
    for (const spoken of [
      'two extension leads for K32C',
      'two extension leads for K 32 C',
      'two extension leads for k three two c',
    ]) {
      const r = parseRequest(spoken, PROJECTS, WEDNESDAY);
      assert.equal(r.forProjectId, 'p-k32c', spoken);
      assert.equal(r.quantity, 2, spoken);
      assert.equal(r.title, 'Extension leads', spoken);
    }
  });

  test('a project is only matched after an explicit "for"', () => {
    // "the polaroid camera" is a thing being asked for, not the Polaroid project.
    // Filing against the wrong job is the mistake that makes people distrust this.
    const r = parseRequest('a polaroid camera', PROJECTS, WEDNESDAY);
    assert.equal(r.forProjectId, null);
    assert.match(r.title, /polaroid camera/i);
  });

  test('an unknown project stays in the title rather than being dropped', () => {
    const r = parseRequest('cable ties for the loading bay', PROJECTS, WEDNESDAY);
    assert.equal(r.forProjectId, null);
    assert.match(r.title, /loading bay/i);
  });

  test('the dates people actually say', () => {
    const cases: [string, string][] = [
      ['bolts by today', '2026-08-12'],
      ['bolts by tomorrow', '2026-08-13'],
      ['bolts by Monday', '2026-08-17'],
      ['bolts in 3 days', '2026-08-15'],
      ['bolts by next week', '2026-08-19'],
    ];
    for (const [spoken, expected] of cases) {
      assert.equal(iso(parseRequest(spoken, PROJECTS, WEDNESDAY).neededBy), expected, spoken);
    }
  });

  test('a weekday always means the NEXT one, never today', () => {
    // Said on a Wednesday, "by Wednesday" is next Wednesday. Nobody asks for
    // something on the day they need it and means the hour they are speaking.
    assert.equal(
      iso(parseRequest('bolts by Wednesday', PROJECTS, WEDNESDAY).neededBy),
      '2026-08-19',
    );
  });

  test('lead-ins are stripped so the title is the thing, not the sentence', () => {
    for (const spoken of [
      'I need a torque wrench',
      'can we get a torque wrench',
      'please order a torque wrench',
      'raise a ticket for a torque wrench',
    ]) {
      assert.match(parseRequest(spoken, PROJECTS, WEDNESDAY).title, /torque wrench/i, spoken);
    }
  });

  test('a quantity is only taken when something is left to ask for', () => {
    // "a replacement for the panel" — "a" here is an article, and reading it as
    // quantity 1 of "replacement" loses the point of the sentence.
    const r = parseRequest('a replacement for the panel', PROJECTS, WEDNESDAY);
    assert.match(r.title, /replacement/i);
  });

  test('empty and punctuation-only input is not a request', () => {
    for (const spoken of ['', '   ', '.']) {
      const r = parseRequest(spoken, PROJECTS, WEDNESDAY);
      assert.equal(r.title, '');
      assert.equal(r.quantity, null);
    }
  });

  test('a long dictation keeps its detail rather than truncating', () => {
    const r = parseRequest(
      'I need 12 M8 stainless bolts and matching washers for K32C by Friday',
      PROJECTS,
      WEDNESDAY,
    );
    assert.equal(r.quantity, 12);
    assert.equal(r.forProjectId, 'p-k32c');
    assert.match(r.title, /stainless bolts and matching washers/i);
  });
});
