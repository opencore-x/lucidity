/**
 * Turning a pile of journal days into something that fits in a prompt.
 *
 * #139 was Lucid answering from a fresh, memoryless session. That got fixed at the session
 * layer, but the deeper problem stood: there was nothing durable for a session to read. This
 * is that something — "how's the sauna project going" should work in a brand new session
 * because Lucid can pull the last few days of journal, not because the session happened to
 * survive.
 *
 * **The context budget is the whole design constraint.** A month of journals is a lot of
 * tokens, and silently blowing the window degrades every answer in ways that look like the
 * model getting worse — which is the most expensive kind of bug, because nobody suspects the
 * retrieval. So this takes an explicit budget, never exceeds it, and *reports* what it left
 * out. Callers are expected to log that.
 */

export interface DigestSegment {
  capturedAt: Date | string;
  transcript: string;
  correctedTranscript?: string | null;
}

export interface DigestDay {
  localDate: string;
  segments: DigestSegment[];
}

export interface BuildJournalDigestInput {
  /** Days in any order; newest is chosen here, not assumed. */
  days: DigestDay[];
  /**
   * What's being asked, when there is a question. Days that share words with it are pulled in
   * ahead of merely older ones. Absent for a briefing, where recency is the only axis.
   */
  query?: string;
  /**
   * Hard ceiling in characters. Characters rather than tokens because counting tokens needs a
   * tokeniser the runtime doesn't have; roughly 4 chars a token, so the default is ~1.5k
   * tokens — enough for several days of talking, small enough to sit beside a persona, memory
   * and a notes digest without crowding the actual conversation.
   */
  maxChars?: number;
  /**
   * Days always included regardless of relevance. Recency is not a tiebreaker, it's a floor:
   * "what did I do yesterday" has no keyword overlap with anything, and a digest that dropped
   * yesterday to make room for a topical match from three weeks ago would be worse at the
   * commonest question there is.
   */
  minRecentDays?: number;
  /**
   * Give every day a share of the budget and cut long ones short, instead of dropping
   * whole days. For reviewing a fixed period, where each day should be heard.
   */
  everyDay?: boolean;
}

export interface JournalDigest {
  /** The prompt-ready text. Empty string when there is nothing to say. */
  text: string;
  /** Local dates actually included, newest first. */
  includedDays: string[];
  /** Local dates left out for budget. Log this — a silently truncated digest is invisible. */
  droppedDays: string[];
  /** With `everyDay`: local dates whose words were cut short. Log these too. */
  truncatedDays?: string[];
  chars: number;
}

const DEFAULT_MAX_CHARS = 6000;
const DEFAULT_MIN_RECENT_DAYS = 3;

/** Words too common to signal anything. Kept tiny on purpose — a long stopword list is a
 *  tuning exercise, and the scoring only needs to beat "no relevance at all". */
const STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'but', 'if', 'is', 'are', 'was', 'were', 'be', 'been',
  'to', 'of', 'in', 'on', 'at', 'for', 'with', 'about', 'from', 'by', 'as', 'it', 'its',
  'this', 'that', 'these', 'those', 'i', 'you', 'we', 'they', 'he', 'she', 'my', 'your',
  'me', 'do', 'did', 'does', 'have', 'has', 'had', 'what', 'when', 'how', 'why', 'who',
  'go', 'going', 'get', 'got', 'any', 'all', 'so', 'up', 'out', 'not', 'no', 'yes',
]);

function terms(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 2 && !STOPWORDS.has(w));
}

function wordsOf(segment: DigestSegment): string {
  // The correction when someone has fixed it — same rule as the extractor and the UI. A
  // digest quoting "JackWare" at a model that was told the company is "Jaquar" is worse than
  // useless.
  return segment.correctedTranscript ?? segment.transcript;
}

/**
 * Captures are rendered in the order they were spoken but WITHOUT a clock time, deliberately.
 *
 * `journal_segments.captured_at` is a Postgres `timestamp` *without* time zone, and drizzle
 * writes a JS Date into one by rendering it in the API process's local time. So the same
 * capture is stored as 13:07 by a server running in UTC and as 18:37 by one running in
 * Asia/Kolkata, and the API labels both "Z" on the way out. Every clock time downstream is
 * therefore off by the writing server's offset — the phone's own UI shows one of these
 * captures as "12:07 AM" when it was actually spoken at 18:37.
 *
 * Ordering survives that (the error is a constant offset within a server), so the sequence is
 * still true. The time of day is not, and telling a model "you said this at 12:07 AM" when it
 * was early evening is exactly the kind of confident wrongness this digest exists to avoid.
 * The date comes from `local_date`, which the phone computes and which is unaffected.
 *
 * Put the times back once the column is `timestamptz`. Tracked separately.
 */
function renderDay(day: DigestDay): string {
  const lines = [`${day.localDate}:`];
  for (const s of [...day.segments].sort(
    (a, b) => new Date(a.capturedAt).getTime() - new Date(b.capturedAt).getTime(),
  )) {
    const words = wordsOf(s).trim();
    if (!words) continue;
    lines.push(`  ${words}`);
  }
  return lines.join('\n');
}

function shareAcrossDays(days: DigestDay[], maxChars: number): JournalDigest {
  const rendered = days.map(renderDay);
  const truncatedDays: string[] = [];
  let left = maxChars - (rendered.length - 1);
  // Shortest first, so what a quiet day leaves unused goes to the long ones.
  rendered
    .map((_, index) => index)
    .sort((a, b) => rendered[a]!.length - rendered[b]!.length)
    .forEach((index, done) => {
      const share = Math.floor(left / (rendered.length - done));
      if (rendered[index]!.length > share) {
        rendered[index] = `${rendered[index]!.slice(0, Math.max(share - 1, 0))}…`;
        truncatedDays.push(days[index]!.localDate);
      }
      left -= rendered[index]!.length;
    });
  const text = rendered.join('\n');
  return {
    text,
    includedDays: days.map((d) => d.localDate),
    droppedDays: [],
    truncatedDays,
    chars: text.length,
  };
}

/**
 * Recency first, then relevance, then whatever fits.
 *
 * Days are emitted newest-first so the model reads the most recent thing first — the ordering
 * a person assumes when they say "recently".
 */
export function buildJournalDigest(input: BuildJournalDigestInput): JournalDigest {
  const maxChars = input.maxChars ?? DEFAULT_MAX_CHARS;
  const minRecent = input.minRecentDays ?? DEFAULT_MIN_RECENT_DAYS;

  const byRecency = [...input.days]
    .filter((d) => d.segments.some((s) => wordsOf(s).trim().length > 0))
    .sort((a, b) => (a.localDate < b.localDate ? 1 : a.localDate > b.localDate ? -1 : 0));

  if (byRecency.length === 0) {
    return { text: '', includedDays: [], droppedDays: [], chars: 0 };
  }
  if (input.everyDay) return shareAcrossDays(byRecency, maxChars);

  const queryTerms = new Set(input.query ? terms(input.query) : []);
  const score = (day: DigestDay): number => {
    if (queryTerms.size === 0) return 0;
    const dayTerms = new Set(terms(day.segments.map(wordsOf).join(' ')));
    let hits = 0;
    for (const t of queryTerms) if (dayTerms.has(t)) hits += 1;
    return hits;
  };

  // The floor: the most recent days go in whatever they say.
  const mustHave = byRecency.slice(0, minRecent);
  const rest = byRecency.slice(minRecent);

  // Then the rest by relevance, ties broken by recency (rest is already newest-first, and
  // sort is stable in every engine this runs on).
  const ranked = [...rest].sort((a, b) => score(b) - score(a));
  // A day with no relevance at all is only worth including if there's a budget to spare and no
  // query was asked — otherwise it's noise displacing conversation.
  const candidates = queryTerms.size > 0 ? ranked.filter((d) => score(d) > 0) : ranked;

  const chosen: DigestDay[] = [];
  const dropped: string[] = [];
  let used = 0;

  for (const day of [...mustHave, ...candidates]) {
    const rendered = renderDay(day);
    const cost = rendered.length + 1;
    if (used + cost > maxChars && chosen.length > 0) {
      dropped.push(day.localDate);
      continue;
    }
    chosen.push(day);
    used += cost;
  }

  // Anything that never got considered is still dropped, and still worth reporting.
  for (const day of ranked) {
    if (!chosen.includes(day) && !dropped.includes(day.localDate)) dropped.push(day.localDate);
  }

  // Re-sort for output: the model reads newest first.
  chosen.sort((a, b) => (a.localDate < b.localDate ? 1 : a.localDate > b.localDate ? -1 : 0));

  let text = chosen.map(renderDay).join('\n');
  // A single day longer than the entire budget still has to fit — better a truncated day than
  // no journal at all, and the marker tells the model the words stop rather than the day being
  // over.
  if (text.length > maxChars) text = `${text.slice(0, maxChars - 1)}…`;

  return {
    text,
    includedDays: chosen.map((d) => d.localDate),
    droppedDays: dropped,
    chars: text.length,
  };
}
