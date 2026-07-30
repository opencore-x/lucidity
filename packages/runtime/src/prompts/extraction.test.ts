import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildExtractionPrompt,
  parseExtractionOutput,
  locateQuote,
  resolveObservations,
  type ExtractionCatalogue,
  type RawObservation,
} from './extraction.js';

const TRANSCRIPT =
  'Visited Jaquar about the sauna project, quote came back too high, ' +
  'walked back to the office instead of driving. About 8,201 steps.';

const CATALOGUE: ExtractionCatalogue = {
  projects: [{ id: 'proj-sauna', name: 'Sauna renovation — ground floor' }],
  tasks: [{ id: 'task-quote', name: 'Get a quote from Jaquar' }],
  people: [{ id: 'user-ankit', name: 'Ankit', hint: '@ankit' }],
};

const raw = (over: Partial<RawObservation> = {}): RawObservation => ({
  kind: 'activity',
  label: 'walked back to the office',
  quote: 'walked back to the office instead of driving',
  ...over,
});

// ---- the prompt ------------------------------------------------------------

test('prompt: the catalogue ids are offered for linking', () => {
  const { userPrompt } = buildExtractionPrompt({
    transcript: TRANSCRIPT,
    localDate: '2026-07-20',
    capturedAt: new Date('2026-07-20T14:00:00Z'),
    catalogue: CATALOGUE,
  });
  assert.ok(userPrompt.includes('proj-sauna'));
  assert.ok(userPrompt.includes('Sauna renovation — ground floor'));
  assert.ok(userPrompt.includes('@ankit'));
  assert.ok(userPrompt.includes(TRANSCRIPT));
});

// An empty catalogue has to say so rather than render a blank heading, or the model reads
// the gap as "the list was cut off" and starts inventing ids to fill it.
test('prompt: an empty catalogue section says "none"', () => {
  const { userPrompt } = buildExtractionPrompt({
    transcript: TRANSCRIPT,
    localDate: '2026-07-20',
    capturedAt: '2026-07-20T14:00:00Z',
    catalogue: { projects: [], tasks: [], people: [] },
  });
  assert.ok(userPrompt.includes('Projects: none'));
  assert.ok(userPrompt.includes('People: none'));
});

// ---- parsing the reply -----------------------------------------------------

test('parse: a bare JSON object', () => {
  const r = parseExtractionOutput('{"observations":[{"kind":"fact","label":"a","quote":"b"}]}');
  assert.equal(r.error, undefined);
  assert.equal(r.observations.length, 1);
});

test('parse: a fenced block', () => {
  const r = parseExtractionOutput('```json\n{"observations":[]}\n```');
  assert.equal(r.error, undefined);
  assert.deepEqual(r.observations, []);
});

// "Return ONLY JSON" is a request, not a guarantee.
test('parse: survives a sentence of preamble', () => {
  const r = parseExtractionOutput('Here you go:\n{"observations":[]}\nHope that helps!');
  assert.equal(r.error, undefined);
});

// A half-parsed extraction is worse than a failed one: the failure is recorded and retried,
// the silent partial is stored as if it were the whole truth.
test('parse: malformed JSON is an error, not an empty result', () => {
  const r = parseExtractionOutput('{"observations":[{"kind":]}');
  assert.ok(r.error);
  assert.equal(r.observations.length, 0);
});

test('parse: no JSON at all is an error', () => {
  const r = parseExtractionOutput("I couldn't find anything in that.");
  assert.ok(r.error);
});

test('parse: the wrong shape is an error', () => {
  assert.ok(parseExtractionOutput('{"items":[]}').error);
  assert.ok(parseExtractionOutput('{"observations":"none"}').error);
});

// ---- locating the quote ----------------------------------------------------

test('locate: an exact quote', () => {
  const at = locateQuote(TRANSCRIPT, 'Jaquar');
  assert.deepEqual(at, { startOffset: 8, endOffset: 14 });
  assert.equal(TRANSCRIPT.slice(8, 14), 'Jaquar');
});

// Dictation puts line breaks in unpredictable places, and a model re-flowing a quote onto
// one line is the commonest way a verbatim copy stops being byte-identical.
test('locate: whitespace differences still match', () => {
  const wrapped = 'walked back\nto   the office';
  const at = locateQuote(wrapped, 'walked back to the office');
  assert.ok(at);
  assert.equal(wrapped.slice(at.startOffset, at.endOffset), wrapped);
});

test('locate: a paraphrase does not match', () => {
  assert.equal(locateQuote(TRANSCRIPT, 'he walked to his office'), null);
});

test('locate: an empty quote does not match', () => {
  assert.equal(locateQuote(TRANSCRIPT, '   '), null);
});

// A quote full of regex metacharacters must be matched literally, not compiled.
test('locate: regex metacharacters are escaped', () => {
  const text = 'the quote (a+b) came back high';
  const at = locateQuote(text, '(a+b)');
  assert.ok(at);
  assert.equal(text.slice(at.startOffset, at.endOffset), '(a+b)');
});

// ---- resolving -------------------------------------------------------------

test('resolve: a good observation gets offsets that quote the right words', () => {
  const { observations, dropped } = resolveObservations(TRANSCRIPT, [raw()], CATALOGUE);
  assert.equal(dropped.length, 0);
  assert.equal(observations.length, 1);
  const o = observations[0]!;
  assert.equal(
    TRANSCRIPT.slice(o.startOffset, o.endOffset),
    'walked back to the office instead of driving',
  );
});

test('resolve: a catalogue id is kept', () => {
  const { observations } = resolveObservations(
    TRANSCRIPT,
    [raw({ kind: 'mention', label: 'the sauna project', quote: 'the sauna project', projectId: 'proj-sauna' })],
    CATALOGUE,
  );
  assert.equal(observations[0]?.projectId, 'proj-sauna');
});

// The catalogue is the only source of truth about what exists. An id the model invented is
// treated as no link — the observation survives, the claim doesn't.
test('resolve: an invented id becomes no link, not a dropped observation', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [raw({ projectId: 'proj-does-not-exist', taskId: 'nope', personUserId: 'nobody' })],
    CATALOGUE,
  );
  assert.equal(dropped.length, 0);
  assert.equal(observations[0]?.projectId, null);
  assert.equal(observations[0]?.taskId, null);
  assert.equal(observations[0]?.personUserId, null);
});

// This is the one that matters: a quote the model paraphrased means the evidence would be
// the wrong words, and showing someone the wrong words is worse than showing them nothing.
test('resolve: a quote that is not in the transcript is dropped with a reason', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [raw({ quote: 'he strolled back to his office' })],
    CATALOGUE,
  );
  assert.equal(observations.length, 0);
  assert.equal(dropped.length, 1);
  assert.match(dropped[0]!.reason, /not in the transcript/);
});

test('resolve: an unknown kind is dropped', () => {
  const { dropped } = resolveObservations(TRANSCRIPT, [raw({ kind: 'vibe' })], CATALOGUE);
  assert.match(dropped[0]!.reason, /unknown kind/);
});

test('resolve: a missing label or quote is dropped', () => {
  const { dropped } = resolveObservations(
    TRANSCRIPT,
    [raw({ label: '   ' }), { kind: 'fact', label: 'x' } as RawObservation],
    CATALOGUE,
  );
  assert.equal(dropped.length, 2);
});

test('resolve: value and unit survive together', () => {
  const { observations } = resolveObservations(
    TRANSCRIPT,
    [raw({ quote: 'About 8,201 steps.', value: 8201, unit: 'steps' })],
    CATALOGUE,
  );
  assert.equal(observations[0]?.value, 8201);
  assert.equal(observations[0]?.unit, 'steps');
});

// "walked" is still true even when the step count came back mangled — drop the pair, keep
// the observation. The API rejects a half-supplied pair outright, so this has to be clean.
test('resolve: a number with no unit is stripped, not fatal', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [
      raw({ label: 'number only', quote: 'Visited Jaquar', value: 8201 }),
      raw({ label: 'unit only', quote: 'About 8,201 steps.', unit: 'steps' }),
    ],
    CATALOGUE,
  );
  assert.equal(dropped.length, 0);
  assert.equal(observations.length, 2);
  for (const o of observations) {
    assert.equal(o.value, undefined);
    assert.equal(o.unit, undefined);
  }
});

// A missing or nonsensical confidence must not become NaN in a NOT NULL column.
test('resolve: confidence falls back to 0.5 when absent or out of range', () => {
  const { observations } = resolveObservations(
    TRANSCRIPT,
    [
      raw({ label: 'absent', quote: 'Visited Jaquar', confidence: null }),
      raw({ label: 'out of range', quote: 'the sauna project', confidence: 4 }),
      raw({ label: 'in range', quote: 'About 8,201 steps.', confidence: 0.9 }),
    ],
    CATALOGUE,
  );
  assert.equal(observations[0]?.confidence, 0.5);
  assert.equal(observations[1]?.confidence, 0.5);
  assert.equal(observations[2]?.confidence, 0.9);
});

// Finding nothing is a real answer, not a failure.
test('resolve: an empty list resolves to an empty list', () => {
  const { observations, dropped } = resolveObservations(TRANSCRIPT, [], CATALOGUE);
  assert.equal(observations.length, 0);
  assert.equal(dropped.length, 0);
});

// ---- dedupe ----------------------------------------------------------------
// A live capture returned both "three from own team attended" and "Neucleosoft team" over
// the byte-identical span. Each duplicate is another row someone has to accept by hand.

test('dedupe: same kind over the same span collapses, highest confidence wins', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [
      raw({ kind: 'fact', label: 'quote was high', confidence: 0.4 }),
      raw({ kind: 'fact', label: 'the quote came back high', confidence: 0.9 }),
    ],
    CATALOGUE,
  );
  assert.equal(observations.length, 1);
  assert.equal(observations[0]?.confidence, 0.9);
  assert.equal(observations[0]?.label, 'the quote came back high');
  assert.match(dropped[0]!.reason, /duplicate/);
});

// Deliberately narrow: a fact about team size and a mention of the company genuinely both
// live in one sentence, and collapsing those would lose information.
test('dedupe: different kinds over one span are both kept', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [raw({ kind: 'fact', label: 'a' }), raw({ kind: 'mention', label: 'b' })],
    CATALOGUE,
  );
  assert.equal(observations.length, 2);
  assert.equal(dropped.length, 0);
});

test('dedupe: the same label in different words collapses across spans', () => {
  const { observations } = resolveObservations(
    TRANSCRIPT,
    [
      raw({ label: 'Walked to the office!', quote: 'walked back to the office' }),
      raw({ label: 'walked to the office', quote: 'Jaquar' }),
    ],
    CATALOGUE,
  );
  assert.equal(observations.length, 1);
});

test('dedupe: distinct observations survive', () => {
  const { observations, dropped } = resolveObservations(
    TRANSCRIPT,
    [
      raw({ label: 'walked to the office', quote: 'walked back to the office' }),
      raw({ label: 'visited Jaquar', quote: 'Visited Jaquar' }),
    ],
    CATALOGUE,
  );
  assert.equal(observations.length, 2);
  assert.equal(dropped.length, 0);
});
