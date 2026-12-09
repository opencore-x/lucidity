import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildJournalDigest, type DigestDay } from './digest.js';

const day = (localDate: string, ...texts: string[]): DigestDay => ({
  localDate,
  segments: texts.map((transcript, i) => ({
    capturedAt: `${localDate}T0${i + 8}:30:00Z`,
    transcript,
  })),
});

const WEEK: DigestDay[] = [
  day('2026-07-20', 'Visited Jaquar about the sauna project, quote came back too high.'),
  day('2026-07-21', 'Walked to the office. Long standup.'),
  day('2026-07-22', 'Wrote the migration for the journal tables.'),
  day('2026-07-23', 'Slept badly. Short day.'),
  day('2026-07-24', 'Shipped the capture screen.'),
];

test('empty in, empty out', () => {
  const d = buildJournalDigest({ days: [] });
  assert.equal(d.text, '');
  assert.deepEqual(d.includedDays, []);
});

// A day with only blank captures is not a day worth spending budget on.
test('days with no words are skipped', () => {
  const d = buildJournalDigest({ days: [day('2026-07-20', '   ', '')] });
  assert.equal(d.text, '');
});

test('newest first, because that is what "recently" means', () => {
  const d = buildJournalDigest({ days: WEEK, minRecentDays: 5 });
  assert.deepEqual(d.includedDays, [
    '2026-07-24',
    '2026-07-23',
    '2026-07-22',
    '2026-07-21',
    '2026-07-20',
  ]);
  assert.ok(d.text.indexOf('2026-07-24') < d.text.indexOf('2026-07-20'));
});

test('input order does not matter — recency is computed, not assumed', () => {
  const shuffled = [WEEK[2]!, WEEK[0]!, WEEK[4]!, WEEK[1]!, WEEK[3]!];
  const d = buildJournalDigest({ days: shuffled, minRecentDays: 5 });
  assert.equal(d.includedDays[0], '2026-07-24');
});

// The floor. "What did I do yesterday" shares no words with anything, and a digest that
// dropped yesterday for a topical match from last month would be worse at the commonest
// question there is.
test('the most recent days are included regardless of the query', () => {
  const d = buildJournalDigest({ days: WEEK, query: 'sauna', minRecentDays: 3 });
  assert.ok(d.includedDays.includes('2026-07-24'));
  assert.ok(d.includedDays.includes('2026-07-23'));
  assert.ok(d.includedDays.includes('2026-07-22'));
});

test('a relevant older day is pulled in past the floor', () => {
  const d = buildJournalDigest({ days: WEEK, query: 'how is the sauna project going', minRecentDays: 3 });
  assert.ok(d.includedDays.includes('2026-07-20'), 'the sauna day should be retrieved');
  assert.ok(d.text.includes('Jaquar'));
});

// Without this, every question drags in the whole fortnight and the actual conversation gets
// squeezed.
test('irrelevant older days are left out when a query is given', () => {
  const d = buildJournalDigest({ days: WEEK, query: 'sauna', minRecentDays: 1 });
  assert.ok(!d.includedDays.includes('2026-07-21'), 'the walking day is not about the sauna');
  assert.ok(d.droppedDays.includes('2026-07-21'));
});

test('with no query, recency is the only axis', () => {
  const d = buildJournalDigest({ days: WEEK, minRecentDays: 1 });
  assert.equal(d.includedDays.length, 5);
});

// A query that reduces to nothing after stopwords falls back to recency — and that is the
// right answer rather than a degradation, because "what did I do" IS a recency question.
// This test asserted the opposite at first; the code was right and the test was wrong.
test('a query of only common words falls back to recency', () => {
  const d = buildJournalDigest({ days: WEEK, query: 'what did I do', minRecentDays: 1 });
  assert.equal(d.includedDays.length, 5);
  assert.equal(d.droppedDays.length, 0);
});

// The budget is the whole design constraint. Blowing it degrades every answer in a way that
// looks like the model getting worse.
test('the budget is never exceeded', () => {
  const d = buildJournalDigest({ days: WEEK, maxChars: 120, minRecentDays: 5 });
  assert.ok(d.chars <= 120, `used ${d.chars}`);
  assert.ok(d.text.length <= 120);
});

test('what got dropped is reported, not swallowed', () => {
  const d = buildJournalDigest({ days: WEEK, maxChars: 120, minRecentDays: 5 });
  assert.ok(d.droppedDays.length > 0);
  assert.equal(d.includedDays.length + d.droppedDays.length, WEEK.length);
});

// Better a truncated day than no journal at all — but it has to be marked, so the model reads
// "the words stop here" rather than "the day ended here".
test('one huge day is truncated with a marker rather than dropped', () => {
  const huge = day('2026-07-24', 'x'.repeat(5000));
  const d = buildJournalDigest({ days: [huge], maxChars: 200 });
  assert.ok(d.text.length <= 200);
  assert.ok(d.text.endsWith('…'));
  assert.deepEqual(d.includedDays, ['2026-07-24']);
});

// Same rule as the extractor and the UI. A digest quoting what Whisper misheard, at a model
// that has been told the real name, is worse than useless.
test('a corrected transcript is what gets read', () => {
  const d = buildJournalDigest({
    days: [
      {
        localDate: '2026-07-24',
        segments: [
          {
            capturedAt: '2026-07-24T09:00:00Z',
            transcript: 'I went to JackWare today.',
            correctedTranscript: 'I went to Jaquar today.',
          },
        ],
      },
    ],
  });
  assert.ok(d.text.includes('Jaquar'));
  assert.ok(!d.text.includes('JackWare'));
});

test('captures within a day read in the order they were spoken', () => {
  const d = buildJournalDigest({
    days: [
      {
        localDate: '2026-07-24',
        segments: [
          { capturedAt: '2026-07-24T18:00:00Z', transcript: 'evening thought' },
          { capturedAt: '2026-07-24T09:00:00Z', transcript: 'morning thought' },
        ],
      },
    ],
  });
  assert.ok(d.text.indexOf('morning thought') < d.text.indexOf('evening thought'));
});

// The stopwords still have to earn their keep: a real question must not match every day
// merely because they share "the" and "was".
test('common words in a real query do not make everything relevant', () => {
  const d = buildJournalDigest({
    days: WEEK,
    query: 'was the sauna quote from the supplier any good',
    minRecentDays: 1,
  });
  assert.ok(d.includedDays.includes('2026-07-20'), 'the sauna/quote day matches');
  assert.ok(!d.includedDays.includes('2026-07-23'), 'the "slept badly" day does not');
});

// captured_at is a `timestamp` without time zone and drizzle writes it in the API process's
// local time, so the stored clock face is off by the writing server's offset and the API
// labels it "Z" regardless. Ordering survives a constant offset; the time of day does not.
test('no clock time is asserted, because the stored one cannot be trusted', () => {
  const d = buildJournalDigest({
    days: [
      {
        localDate: '2026-07-30',
        segments: [{ capturedAt: '2026-07-30T18:37:52.999Z', transcript: 'went to Jaquar' }],
      },
    ],
  });
  assert.ok(d.text.includes('2026-07-30'), 'the local date is trustworthy and is kept');
  assert.ok(!d.text.includes('18:37'), 'the clock time is not');
  assert.ok(!/\d\d:\d\d/.test(d.text));
});

test('everyDay cuts long days short instead of dropping any, within the budget', () => {
  const days = [
    day('2026-07-24', 'Sunday ' + 'talked a lot. '.repeat(200)),
    day('2026-07-23', 'Short and whole.'),
    day('2026-07-20', 'Monday ' + 'also long. '.repeat(200)),
  ];
  const d = buildJournalDigest({ days, maxChars: 400, everyDay: true });

  assert.ok(d.text.length <= 400);
  assert.deepEqual(d.includedDays, ['2026-07-24', '2026-07-23', '2026-07-20']);
  assert.deepEqual(d.droppedDays, []);
  assert.deepEqual(d.truncatedDays?.sort(), ['2026-07-20', '2026-07-24']);
  assert.ok(d.text.includes('Sunday'));
  assert.ok(d.text.includes('Short and whole.'));
  assert.ok(d.text.includes('Monday'));
  // What the short day did not use went to the long ones.
  assert.ok(d.text.length > 390);
});
