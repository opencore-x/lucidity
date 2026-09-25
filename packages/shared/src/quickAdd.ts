import { casual } from 'chrono-node/en';

/**
 * Quick add: recognise a due date/time and a `#project` in a task title while it is typed.
 *
 * Deterministic and local, so it runs on every keystroke and costs nothing. The result is text
 * ranges plus calendar values, never instants: the caller turns a calendar date into a Date in
 * the timezone it cares about (the device's own, on the phone).
 *
 * `#` is for projects and `@` is reserved for people. `#12` stays a task reference.
 */

export type CalendarDate = { year: number; month: number; day: number };
export type ClockTime = { hour: number; minute: number };
export type QuickAddProject = { id: string; name: string; key?: string | null };

export type QuickAddDateToken = {
  kind: 'date';
  /** Stable while the matched words are unchanged, so a dismissal survives further typing. */
  key: string;
  start: number;
  end: number;
  text: string;
  date: CalendarDate;
  time: ClockTime | null;
};

export type QuickAddProjectToken = {
  kind: 'project';
  key: string;
  start: number;
  end: number;
  text: string;
  projectId: string;
  name: string;
};

export type QuickAddToken = QuickAddDateToken | QuickAddProjectToken;

export type QuickAddOptions = {
  now: Date;
  /** IANA zone the calendar is read in. Defaults to the runtime's local zone. */
  timeZone?: string;
  /** Destinations `#` may name. Omit to skip project recognition entirely. */
  projects?: QuickAddProject[];
  /** Also recognise dates. Defaults to true. */
  dates?: boolean;
  /** Token keys the user chose to keep as plain text. */
  ignore?: readonly string[];
};

const NUMERIC_DATE = /(?<![\d-])\b\d{1,2}[/.\-]\d{1,2}(?:[/.\-]\d{2,4})?\b/;
const RECURRENCE = /\b(?:every|each)\s+(?:(?:other|\d+)\s+)?(?:day|week|month|year|morning|evening|night|weekday|weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)s?\b|\b(?:daily|weekly|monthly|yearly)\b/i;
const RELATIVE_TIME = /\b(?:in\s+(?:an?|\d+)\s+(?:hours?|minutes?|mins?)|(?:an?|\d+)\s+(?:hours?|minutes?|mins?)\s+from now)\b/i;
const NOON_OR_MIDNIGHT = /\b(?:noon|midday|midnight)\b/i;
const TWENTY_FOUR_HOUR = /\b[01]\d:\d\d\b/;
const PAST_REFERENCE = /\b(?:last|previous|yesterday|ago)\b/i;
/** Words Chrono reads as a date that are far more often just words: "sun cream", "morning run". */
const ORDINARY_WORD = /^(?:sun|sat|wed|morning|afternoon|evening|night)$/i;
/** Words that only existed to introduce the date, dropped with it from the title. */
const LEADING_PREPOSITION = /(?:^|\s)(?:on|at|by|due|before|for)\s*$/i;

function partsIn(date: Date, timeZone?: string) {
  // The phone reads its own zone, which needs no Intl. That keeps "is 9am still ahead?" off each
  // JS engine's handling of 24-hour formatting options.
  if (!timeZone) {
    return {
      year: date.getFullYear(), month: date.getMonth() + 1, day: date.getDate(),
      hour: date.getHours(), minute: date.getMinutes(), second: date.getSeconds(),
    };
  }
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric',
    hour: 'numeric', minute: 'numeric', second: 'numeric',
  }).formatToParts(date);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value);
  // Some engines write midnight as 24 even with h23.
  return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour') % 24, minute: get('minute'), second: get('second') };
}

/** Minutes east of UTC for `timeZone` at `date`, the shape Chrono's reference expects. */
function offsetMinutes(date: Date, timeZone?: string): number {
  if (!timeZone) return -date.getTimezoneOffset();
  const p = partsIn(date, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(date.getTime() / 1000) * 1000) / 60_000);
}

const dayNumber = (d: CalendarDate) => Date.UTC(d.year, d.month - 1, d.day) / 86_400_000;

function addDays(d: CalendarDate, days: number): CalendarDate {
  const next = new Date(Date.UTC(d.year, d.month - 1, d.day + days));
  return { year: next.getUTCFullYear(), month: next.getUTCMonth() + 1, day: next.getUTCDate() };
}

function validDate(d: CalendarDate): boolean {
  const check = new Date(Date.UTC(d.year, d.month - 1, d.day));
  return check.getUTCFullYear() === d.year && check.getUTCMonth() === d.month - 1 && check.getUTCDate() === d.day;
}

const minutesOf = (t: ClockTime) => t.hour * 60 + t.minute;

/** `#Name` or `#KEY`, ending at a word boundary. Any name beats any key, then longest first. */
function findProject(text: string, projects: QuickAddProject[], ignore: ReadonlySet<string>) {
  const labels = [
    ...[...projects].sort((a, b) => b.name.length - a.name.length).map((project) => ({ project, label: project.name })),
    ...projects.map((project) => ({ project, label: project.key ?? '' })),
  ].filter(({ label }) => label.trim());
  for (let i = text.indexOf('#'); i !== -1; i = text.indexOf('#', i + 1)) {
    if (i > 0 && !/[\s(]/.test(text[i - 1]!)) continue;
    const rest = text.slice(i + 1);
    if (/^\d/.test(rest)) continue;
    const lower = rest.toLowerCase();
    for (const { project, label } of labels) {
      const candidate = label.toLowerCase();
      if (!lower.startsWith(candidate)) continue;
      const after = rest[candidate.length];
      if (after !== undefined && !/[\s.,;:!?)]/.test(after)) continue;
      const token: QuickAddProjectToken = {
        kind: 'project', key: `project:${candidate}`, start: i, end: i + 1 + candidate.length,
        text: text.slice(i, i + 1 + candidate.length), projectId: project.id, name: project.name,
      };
      if (!ignore.has(token.key)) return token;
    }
  }
  return null;
}

function findDate(text: string, options: QuickAddOptions, ignore: ReadonlySet<string>, skip: (start: number, end: number) => boolean) {
  const { now, timeZone } = options;
  const today: CalendarDate = partsIn(now, timeZone);
  const nowClock = partsIn(now, timeZone);
  // "6.30 pm" is a time in most of the world; Chrono reads it as a decimal. Same length, so the
  // ranges it reports still index into the original text.
  const normalized = text.replace(/\b(\d{1,2})\.(\d{2})(\s*[ap]\.?m\.?\b)/gi, '$1:$2$3');
  const results = casual.parse(normalized, { instant: now, timezone: offsetMinutes(now, timeZone) });
  for (const result of results) {
    const start = result.index;
    const end = start + result.text.length;
    const words = text.slice(start, end);
    const key = `date:${words.toLowerCase()}`;
    if (ignore.has(key) || skip(start, end)) continue;
    // "Monday.com" is a product, not a weekday.
    if (ORDINARY_WORD.test(result.text) || /^\.[a-z]/i.test(text.slice(end, end + 2))) continue;
    // Ranges, repeats and numeric dates like 03/04 need a decision the typist hasn't made.
    if (result.end || RECURRENCE.test(text) || NUMERIC_DATE.test(result.text)) continue;
    const s = result.start;
    // A month with no day ("the march", "in March") is too vague to set a deadline from.
    if (s.isCertain('month') && !s.isCertain('day') && !s.isCertain('weekday')) continue;
    const relative = RELATIVE_TIME.test(result.text);
    if (s.isCertain('timezoneOffset') && !relative) continue;

    let date: CalendarDate;
    let time: ClockTime | null = null;
    if (relative) {
      const at = partsIn(s.date(), timeZone);
      date = { year: at.year, month: at.month, day: at.day };
      time = { hour: at.hour, minute: at.minute };
    } else {
      date = { year: s.get('year')!, month: s.get('month')!, day: s.get('day')! };
      if (!validDate(date)) continue;
      if (s.isCertain('hour')) {
        let hour = s.get('hour')!;
        // A bare "at 6" is evening and "at 9" is morning. Shown before saving, so a wrong
        // guess costs a tap rather than a missed deadline.
        if (!s.isCertain('meridiem') && hour >= 1 && hour <= 7
          && !NOON_OR_MIDNIGHT.test(result.text) && !TWENTY_FOUR_HOUR.test(result.text)) hour += 12;
        time = { hour, minute: s.get('minute') ?? 0 };
      }
      const certainDay = s.isCertain('day') || s.isCertain('weekday');
      // Roll omitted years and weekdays by calendar day, never by Chrono's implied noon.
      if (dayNumber(date) < dayNumber(today) && !s.isCertain('year') && !PAST_REFERENCE.test(result.text)) {
        if (s.isCertain('month') && s.isCertain('day')) date = { ...date, year: date.year + 1 };
        else if (s.isCertain('weekday')) date = addDays(date, 7);
      }
      if (time && dayNumber(date) === dayNumber(today) && minutesOf(time) <= minutesOf(nowClock)) {
        // "at 6pm" typed at 7pm means tomorrow; "Sunday 6pm" typed on Sunday evening means next week.
        if (!certainDay) date = addDays(date, 1);
        else if (s.isCertain('weekday') && !s.isCertain('day')) date = addDays(date, 7);
      }
      if (!validDate(date)) continue;
    }
    const past = dayNumber(date) < dayNumber(today)
      || (time !== null && dayNumber(date) === dayNumber(today) && minutesOf(time) <= minutesOf(nowClock));
    if (past) continue;
    return { kind: 'date', key, start, end, text: words, date, time } satisfies QuickAddDateToken;
  }
  return null;
}

/** At most one date and one project, in text order. */
export function parseQuickAdd(text: string, options: QuickAddOptions): QuickAddToken[] {
  const ignore = new Set(options.ignore ?? []);
  const project = options.projects?.length ? findProject(text, options.projects, ignore) : null;
  const overlaps = (start: number, end: number) => !!project && start < project.end && end > project.start;
  const date = options.dates === false ? null : findDate(text, options, ignore, overlaps);
  return [date, project].filter((t): t is QuickAddToken => t !== null).sort((a, b) => a.start - b.start);
}

/** The title with recognised words removed. Falls back to the original if nothing would remain. */
export function stripQuickAdd(text: string, tokens: readonly QuickAddToken[]): string {
  let out = text;
  for (const token of [...tokens].sort((a, b) => b.start - a.start)) {
    let before = out.slice(0, token.start);
    if (token.kind === 'date') before = before.replace(LEADING_PREPOSITION, (m) => (/^\s/.test(m) ? ' ' : ''));
    out = `${before} ${out.slice(token.end)}`;
  }
  const title = out.replace(/\s+([,.;:!?])/g, '$1').replace(/\s{2,}/g, ' ').replace(/^[\s,;:\-–]+|[\s,;:\-–]+$/g, '').trim();
  return title || text.trim();
}

/**
 * The `#fragment` being typed at the end of the text, with the projects it could become. Null
 * when the text doesn't end in a fragment or nothing matches, so a hashtag that isn't a
 * project doesn't keep a suggestion strip open.
 */
export function projectSuggestions(text: string, projects: readonly QuickAddProject[], limit = 5) {
  const match = /(^|[\s(])#([^#\n]*)$/.exec(text);
  if (!match) return null;
  const query = match[2]!;
  if (/^\d/.test(query) || /\s$/.test(query)) return null;
  const start = match.index + match[1]!.length;
  const q = query.toLowerCase();
  const scored = projects
    .map((p) => {
      const name = p.name.toLowerCase();
      const key = p.key?.toLowerCase() ?? '';
      // Prefix, then key, then the start of a later word; anywhere inside only once the query is
      // long enough that the match means something ("ho" is inside "School").
      const rank = !q ? 3 : name.startsWith(q) ? 0 : key.startsWith(q) ? 1
        : name.split(/\s+/).some((w) => w.startsWith(q)) ? 2 : q.length >= 3 && name.includes(q) ? 3 : -1;
      return { project: p, rank };
    })
    .filter((s) => s.rank >= 0)
    .sort((a, b) => a.rank - b.rank || a.project.name.localeCompare(b.project.name))
    .slice(0, limit)
    .map((s) => s.project);
  // Typed out in full already: the chip says so, a strip offering the same name again is noise.
  if (scored.length === 1 && scored[0]!.name.toLowerCase() === q) return null;
  return scored.length ? { start, query, projects: scored } : null;
}

const WEEKDAY_NAMES = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Words for a date and time that read naturally in a title and parse back to exactly the same
 * value: "today", "tomorrow", a weekday within the week, otherwise "28 Sep" (with the year only
 * when it differs). Used to rewrite the title when a chip is changed, so the text never
 * disagrees with the chip.
 */
export function datePhrase(
  date: CalendarDate,
  time: ClockTime | null,
  options: { now: Date; timeZone?: string }
): string {
  const today = partsIn(options.now, options.timeZone);
  const days = dayNumber(date) - dayNumber(today);
  const weekday = new Date(Date.UTC(date.year, date.month - 1, date.day)).getUTCDay();
  const day =
    days === 0 ? 'today'
      : days === 1 ? 'tomorrow'
        : days > 1 && days < 7 ? WEEKDAY_NAMES[weekday]!
          : `${date.day} ${MONTH_NAMES[date.month - 1]}${date.year !== today.year ? ` ${date.year}` : ''}`;
  if (!time) return day;
  const hour = time.hour % 12 || 12;
  const minute = time.minute ? `:${String(time.minute).padStart(2, '0')}` : '';
  return `${day} at ${hour}${minute}${time.hour < 12 ? 'am' : 'pm'}`;
}

/** The text with one recognised token's words replaced. */
export function replaceToken(text: string, token: QuickAddToken, replacement: string): string {
  return `${text.slice(0, token.start)}${replacement}${text.slice(token.end)}`;
}

/** Replace the `#fragment` at `start` with the chosen project's full name. */
export function completeProject(text: string, start: number, project: QuickAddProject): string {
  return `${text.slice(0, start)}#${project.name} `;
}

const HOUR_WORDS = ['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve'];
const HOUR_WORD = `(${HOUR_WORDS.join('|')}|\\d{1,2})`;
const MINUTE_WORDS: Record<string, number> = {
  'oh five': 5, five: 5, ten: 10, fifteen: 15, twenty: 20, 'twenty five': 25, thirty: 30,
  'thirty five': 35, forty: 40, 'forty five': 45, fifty: 50, 'fifty five': 55,
};
const MINUTE_WORD = `(${Object.keys(MINUTE_WORDS).sort((a, b) => b.length - a.length).map((w) => w.replace(' ', '[\\s-]')).join('|')})`;
const MERIDIEM = '(\\s*(?:a\\.?m\\.?|p\\.?m\\.?)(?![a-z]))';
const hourOf = (word: string) => (/^\d/.test(word) ? Number(word) : HOUR_WORDS.indexOf(word.toLowerCase()) + 1);
const minuteOf = (word: string) => MINUTE_WORDS[word.toLowerCase().replace(/[\s-]+/g, ' ')] ?? 0;
const clock = (hour: number, minute: number) => (minute ? `${hour}:${String(minute).padStart(2, '0')}` : `${hour}`);

/**
 * Spoken times in digits, so the quick-add parser reads them: speech recognition writes "monday six
 * pm" and "half past five", and Chrono only reads "monday 6 pm" and "5:30". Only words that are
 * certainly a time change: an hour next to am/pm, after "at", or with "o'clock" or "half past".
 * "buy six eggs" stays as it is. Not for text being typed: the lengths change.
 */
export function spokenTimes(text: string): string {
  const flags = 'gi';
  return text
    .replace(new RegExp(`\\bhalf\\s+past\\s+${HOUR_WORD}\\b`, flags), (_, h: string) => `${hourOf(h)}:30`)
    .replace(new RegExp(`\\bquarter\\s+past\\s+${HOUR_WORD}\\b`, flags), (_, h: string) => `${hourOf(h)}:15`)
    .replace(new RegExp(`\\bquarter\\s+to\\s+${HOUR_WORD}\\b`, flags), (_, h: string) => `${((hourOf(h) + 10) % 12) + 1}:45`)
    .replace(new RegExp(`\\b${HOUR_WORD}\\s+o['’]?\\s?clock\\b`, flags), (_, h: string) => `${hourOf(h)}:00`)
    .replace(new RegExp(`\\b${HOUR_WORD}(?:\\s+${MINUTE_WORD})?${MERIDIEM}`, flags), (_, h: string, m: string | undefined, ap: string) =>
      `${clock(hourOf(h), m ? minuteOf(m) : 0)}${ap}`)
    .replace(new RegExp(`\\b(at\\s+)${HOUR_WORD}(?:\\s+${MINUTE_WORD})?\\b`, flags), (_, at: string, h: string, m: string | undefined) =>
      `${at}${clock(hourOf(h), m ? minuteOf(m) : 0)}`);
}
