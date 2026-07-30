import type { JournalObservationKind } from '@lucidity/shared';

/**
 * Extraction: a spoken transcript in, a list of observations out.
 *
 * Two decisions shape everything here.
 *
 * **The model returns a quote, not offsets.** Character offsets are exactly the kind of
 * arithmetic language models are worst at, and a wrong offset is not a small error — it
 * makes a proposal whose evidence renders as the wrong words, which is worse than no
 * proposal at all. So the model quotes the span verbatim and `locateQuote` finds it with
 * `indexOf`. Offsets become a property of the text rather than a claim about it.
 *
 * **Links are chosen from a catalogue, not invented.** The prompt carries the ids of the
 * things that already exist and the model picks from them, because "the sauna project"
 * will never fuzzy-match a row called "Sauna renovation — ground floor". Anything it
 * returns that wasn't in the catalogue is dropped here, and the API re-checks ownership
 * again on the way in.
 */

/** A thing the extractor may link an observation to. */
export interface CatalogueEntry {
  id: string;
  name: string;
  /** Extra disambiguation shown to the model — a project's status, a person's handle. */
  hint?: string;
}

export interface ExtractionCatalogue {
  projects: CatalogueEntry[];
  tasks: CatalogueEntry[];
  people: CatalogueEntry[];
}

export interface BuildExtractionPromptInput {
  transcript: string;
  /** The local date the capture belongs to, for resolving "this morning". */
  localDate: string;
  /** When it was said, so the model can date what it heard. */
  capturedAt: Date | string;
  catalogue: ExtractionCatalogue;
}

export interface ExtractionPrompt {
  systemPrompt: string;
  userPrompt: string;
}

/** One observation as the model returns it, before offsets are located and links checked. */
export interface RawObservation {
  kind: string;
  label: string;
  quote: string;
  value?: number | null;
  unit?: string | null;
  occurredAt?: string | null;
  confidence?: number | null;
  projectId?: string | null;
  taskId?: string | null;
  personUserId?: string | null;
}

const KINDS: JournalObservationKind[] = ['activity', 'mention', 'commitment', 'fact'];

const SYSTEM_PROMPT = [
  'You read a spoken journal entry and pull out what is actually in it. The person was',
  'talking, not writing — expect false starts, repetition, and sentences that trail off.',
  '',
  'Return ONLY a JSON object, no prose around it, shaped like:',
  '',
  '{"observations":[{"kind":"activity","label":"walked back to the office",',
  '"quote":"walked back to the office instead of driving","value":null,"unit":null,',
  '"occurredAt":null,"confidence":0.8,"projectId":null,"taskId":null,"personUserId":null}]}',
  '',
  'Kinds:',
  '  activity   — something they did. Attach value+unit when a number was said.',
  '  mention    — a person, company or project that came up.',
  '  commitment — something they said they would do.',
  '  fact       — worth remembering, and none of the above.',
  '',
  'Rules that matter more than coverage:',
  '',
  '1. `quote` MUST be copied character-for-character from the transcript. Not tidied, not',
  '   re-punctuated, not a paraphrase. It is how a person checks your work, and a quote',
  '   that does not appear verbatim is discarded along with its observation.',
  '2. `label` is your own short handle for the thing — a few words, not a sentence.',
  '3. Only set projectId, taskId or personUserId to an id from the lists you are given.',
  '   Never invent one. A mention of someone not on the list is still a mention: keep the',
  '   label, leave the id null.',
  '4. value and unit go together or not at all. "8,201 steps" is value 8201, unit "steps".',
  '   "went for a walk" has neither. Never guess a number that was not said.',
  '5. confidence is 0 to 1, and it is about whether the observation is really there — not',
  '   how important it is. Half-heard, ambiguous, or inferred rather than said: below 0.5.',
  '6. Extract nothing rather than something. A test recording, a false start, or thinking',
  '   out loud is an empty list, and an empty list is a perfectly good answer.',
  '7. Do not extract feelings, opinions or self-criticism. This is a record of what',
  '   happened, and inferring a mood from a tired voice is the kind of wrong that makes',
  '   someone stop journalling.',
  '8. Say each thing once. If two entries would mean the same, keep the more specific one.',
  '   Every entry becomes something a person has to accept or reject by hand, and being',
  '   asked twice about one fact is how they stop reading the list.',
].join('\n');

function formatCatalogue(label: string, entries: CatalogueEntry[]): string {
  if (entries.length === 0) return `${label}: none`;
  return [
    `${label}:`,
    ...entries.map((e) => `  ${e.id}  ${e.name}${e.hint ? ` (${e.hint})` : ''}`),
  ].join('\n');
}

export function buildExtractionPrompt(input: BuildExtractionPromptInput): ExtractionPrompt {
  const { transcript, localDate, capturedAt, catalogue } = input;
  const captured = capturedAt instanceof Date ? capturedAt : new Date(capturedAt);

  const userPrompt = [
    `Journal entry for ${localDate}, captured at ${captured.toISOString()}.`,
    '',
    'Things that already exist, for linking. Use these ids exactly, or null.',
    '',
    formatCatalogue('Projects', catalogue.projects),
    '',
    formatCatalogue('Tasks', catalogue.tasks),
    '',
    formatCatalogue('People', catalogue.people),
    '',
    'Transcript:',
    '"""',
    transcript,
    '"""',
  ].join('\n');

  return { systemPrompt: SYSTEM_PROMPT, userPrompt };
}

/**
 * Pulls the JSON object out of a model reply.
 *
 * Tolerant of a fenced block or a sentence of preamble, because "Return ONLY JSON" is a
 * request rather than a guarantee — but deliberately NOT tolerant of malformed JSON. A
 * half-parsed extraction is worse than a failed one: the failure gets recorded and retried,
 * and the silent partial gets stored as if it were the whole truth.
 */
export function parseExtractionOutput(text: string): {
  observations: RawObservation[];
  error?: string;
} {
  const trimmed = text.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/);
  const candidate = fenced?.[1] ? fenced[1].trim() : trimmed;

  // The first '{' through the last '}' — survives a model that says "Here you go:" first.
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end <= start) {
    return { observations: [], error: 'no JSON object in the reply' };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(candidate.slice(start, end + 1));
  } catch (err) {
    return {
      observations: [],
      error: `unparseable JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (typeof parsed !== 'object' || parsed === null || !('observations' in parsed)) {
    return { observations: [], error: 'reply had no `observations` key' };
  }

  const list = (parsed as { observations: unknown }).observations;
  if (!Array.isArray(list)) {
    return { observations: [], error: '`observations` was not an array' };
  }

  return { observations: list as RawObservation[] };
}

/**
 * Finds a quoted span in the transcript and returns its half-open range.
 *
 * Exact first. Failing that, one forgiving pass that matches ignoring differences in
 * whitespace runs — dictation puts line breaks in unpredictable places and a model
 * re-flowing a quote onto one line is the single most common way a verbatim copy stops
 * being byte-identical. Anything looser than that would start matching the wrong words,
 * which is the failure this whole mechanism exists to prevent.
 */
export function locateQuote(
  transcript: string,
  quote: string,
): { startOffset: number; endOffset: number } | null {
  const needle = quote.trim();
  if (needle.length === 0) return null;

  const exact = transcript.indexOf(needle);
  if (exact !== -1) return { startOffset: exact, endOffset: exact + needle.length };

  // Whitespace-insensitive: build a regex from the quote where each run of whitespace
  // matches any run of whitespace, so a re-flowed newline still lands on the right span.
  const escaped = needle
    .split(/\s+/)
    .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('\\s+');
  const match = new RegExp(escaped).exec(transcript);
  if (!match) return null;

  return { startOffset: match.index, endOffset: match.index + match[0].length };
}

export interface ResolvedObservation {
  kind: JournalObservationKind;
  label: string;
  value?: number;
  unit?: string;
  occurredAt?: string;
  confidence: number;
  startOffset: number;
  endOffset: number;
  projectId?: string | null;
  taskId?: string | null;
  personUserId?: string | null;
}

export interface ResolveResult {
  observations: ResolvedObservation[];
  /** Why each rejected observation was rejected — surfaced in the sweep's log, not hidden. */
  dropped: { label: string; reason: string }[];
}

/**
 * Turns what the model said into what the API will accept: quotes become offsets, links are
 * checked against the catalogue that was actually offered, and anything that fails is
 * dropped WITH a reason rather than silently.
 *
 * Dropping is the right move over repairing. A quote that can't be found means the model
 * paraphrased, and an observation whose evidence is a paraphrase is precisely what the
 * review queue must never show.
 */
export function resolveObservations(
  transcript: string,
  raw: RawObservation[],
  catalogue: ExtractionCatalogue,
): ResolveResult {
  const projectIds = new Set(catalogue.projects.map((p) => p.id));
  const taskIds = new Set(catalogue.tasks.map((t) => t.id));
  const peopleIds = new Set(catalogue.people.map((p) => p.id));

  const observations: ResolvedObservation[] = [];
  const dropped: { label: string; reason: string }[] = [];

  for (const item of raw) {
    const label = typeof item?.label === 'string' ? item.label.trim() : '';
    if (!label) {
      dropped.push({ label: '(none)', reason: 'no label' });
      continue;
    }

    if (!KINDS.includes(item.kind as JournalObservationKind)) {
      dropped.push({ label, reason: `unknown kind "${item.kind}"` });
      continue;
    }

    if (typeof item.quote !== 'string') {
      dropped.push({ label, reason: 'no quote' });
      continue;
    }

    const range = locateQuote(transcript, item.quote);
    if (!range) {
      dropped.push({ label, reason: 'quote is not in the transcript' });
      continue;
    }

    // A number without its unit is uninterpretable downstream, and habits read these to
    // build quantified goals. Drop the pair rather than the whole observation — "walked"
    // is still true even when the step count came back mangled.
    const hasPair = typeof item.value === 'number' && Number.isFinite(item.value) && !!item.unit;

    const confidence =
      typeof item.confidence === 'number' && item.confidence >= 0 && item.confidence <= 1
        ? item.confidence
        : 0.5;

    observations.push({
      kind: item.kind as JournalObservationKind,
      label,
      ...(hasPair ? { value: item.value as number, unit: String(item.unit) } : {}),
      ...(item.occurredAt ? { occurredAt: item.occurredAt } : {}),
      confidence,
      startOffset: range.startOffset,
      endOffset: range.endOffset,
      // An id the model made up is treated as no link at all. The catalogue is the only
      // source of truth about what exists, and the API checks ownership again anyway.
      projectId: item.projectId && projectIds.has(item.projectId) ? item.projectId : null,
      taskId: item.taskId && taskIds.has(item.taskId) ? item.taskId : null,
      personUserId:
        item.personUserId && peopleIds.has(item.personUserId) ? item.personUserId : null,
    });
  }

  return dedupe(observations, dropped);
}

/** Case- and punctuation-insensitive, for comparing two labels the model wrote separately. */
function normaliseLabel(label: string): string {
  return label
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Collapses observations that say the same thing twice.
 *
 * This is a real failure mode, not a hypothetical: on a live capture the extractor returned
 * both "three from own team attended" and "Neucleosoft team" over the byte-identical span.
 * Every duplicate becomes a separate row in the review queue, and being asked to accept the
 * same fact twice is precisely how a review queue stops getting opened.
 *
 * The rule is deliberately narrow — same `kind`, AND either the same span or the same label
 * once normalised. Two DIFFERENT kinds over one span are usually two real observations that
 * happen to share their evidence (a `fact` about team size and a `mention` of the company
 * both live in the same sentence), and collapsing those would lose information. Better to
 * leave a near-duplicate in than to eat something distinct.
 *
 * Highest confidence wins, so the survivor is the one the model was surest of.
 */
function dedupe(
  observations: ResolvedObservation[],
  dropped: { label: string; reason: string }[],
): ResolveResult {
  const kept: ResolvedObservation[] = [];

  for (const candidate of observations) {
    const twinIndex = kept.findIndex(
      (existing) =>
        existing.kind === candidate.kind &&
        ((existing.startOffset === candidate.startOffset &&
          existing.endOffset === candidate.endOffset) ||
          normaliseLabel(existing.label) === normaliseLabel(candidate.label)),
    );

    if (twinIndex === -1) {
      kept.push(candidate);
      continue;
    }

    const twin = kept[twinIndex]!;
    const loser = candidate.confidence > twin.confidence ? twin : candidate;
    if (candidate.confidence > twin.confidence) kept[twinIndex] = candidate;
    dropped.push({ label: loser.label, reason: `duplicate of "${kept[twinIndex]!.label}"` });
  }

  return { observations: kept, dropped };
}
