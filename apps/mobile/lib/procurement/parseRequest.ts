/**
 * Turn a spoken sentence into the procurement card's fields.
 *
 * "I need 4 LED bulbs for K32C by Friday" → quantity 4, project K32C, needed by
 * the coming Friday, and "LED bulbs" as what was asked for.
 *
 * Local and deterministic rather than a model call, for two reasons. The card is
 * visible and editable, so a wrong guess costs a tap rather than a bad ticket —
 * which means accuracy matters less here than it would in a silent path. And the
 * person doing this is often standing in a warehouse: a parse that needs a round
 * trip to the Mac isn't there when they need it, and the daemon may not even be
 * awake.
 *
 * It is deliberately conservative. Anything it isn't sure about stays in the title,
 * where a person will read it, rather than being guessed into a field they might
 * not check.
 */

export type ParsedRequest = {
  title: string;
  quantity: number | null;
  /** Id of the project it's FOR, when a name or key matched. */
  forProjectId: string | null;
  neededBy: Date | null;
};

export type ProjectHint = { id: string; name: string; key?: string | null };

const NUMBER_WORDS: Record<string, number> = {
  a: 1,
  an: 1,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  twenty: 20,
  thirty: 30,
  fifty: 50,
  hundred: 100,
};

const WEEKDAYS = [
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
];

/** Openers people say before the actual thing. Stripped so the title isn't "I need a…". */
const LEAD_INS = [
  /^(?:i\s+)?(?:need|want|require|would\s+like)\s+/i,
  /^(?:can\s+(?:we|i)\s+(?:get|have|order)|please\s+(?:get|order)|order|get|buy)\s+/i,
  /^(?:raise|create|make)\s+a\s+(?:new\s+)?(?:ticket|request)\s+for\s+/i,
];

/**
 * Digits and spelled-out digits both, because speech-to-text is inconsistent about
 * which it produces — "K32C" comes back as "K 32 C" or "k three two c" depending on
 * how it was said. Folding both to the same string is what lets a project key match
 * either way, and it's the single highest-value thing in here given our on-device
 * recogniser's ~20% word error rate on jargon.
 */
function normalizeToken(text: string): string {
  let out = text.toLowerCase();
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (value > 12) continue; // only single digits are ever spelled inside a code
    out = out.replace(new RegExp(`\\b${word}\\b`, 'g'), String(value));
  }
  return out.replace(/[^a-z0-9]/g, '');
}

/** How many. Digits win; a number word is accepted only at the very start. */
function extractQuantity(text: string): { quantity: number | null; rest: string } {
  const digits = /(?:^|\s)(\d{1,4})\s+(?=[a-z])/i.exec(text);
  if (digits?.[1]) {
    return {
      quantity: Number(digits[1]),
      rest: (text.slice(0, digits.index) + ' ' + text.slice(digits.index + digits[0].length)).trim(),
    };
  }

  const words = Object.keys(NUMBER_WORDS).join('|');
  const spelled = new RegExp(`^\\s*(${words})\\s+(?=[a-z])`, 'i').exec(text);
  // "a bulb" is one bulb, but treating every "a" as a quantity would turn "a
  // replacement for the panel" into quantity 1 of "replacement". Only when what
  // follows still leaves something to ask for.
  if (spelled?.[1]) {
    const rest = text.slice(spelled[0].length).trim();
    if (rest.length > 0) {
      return { quantity: NUMBER_WORDS[spelled[1].toLowerCase()] ?? null, rest };
    }
  }

  return { quantity: null, rest: text };
}

/**
 * Which project it's for. Matches a project's key or its name, on the normalized
 * form so "K three two C" and "K 32 C" both find K32C.
 *
 * Only after an explicit "for", because a project name appearing incidentally
 * ("the polaroid camera") is not the same as "for Polaroid" — and filing a request
 * against the wrong job is exactly the mistake that makes people distrust this.
 */
function extractProject(
  text: string,
  projects: readonly ProjectHint[],
): { forProjectId: string | null; rest: string } {
  const forClause = /\sfor\s+(.+?)(?:\s+by\s+.+)?$/i.exec(text);
  if (!forClause?.[1]) return { forProjectId: null, rest: text };

  const candidate = normalizeToken(forClause[1]);
  if (!candidate) return { forProjectId: null, rest: text };

  for (const project of projects) {
    const key = project.key ? normalizeToken(project.key) : '';
    const name = normalizeToken(project.name);
    // Whole-token match on the key, containment on the name — a key is short enough
    // that a partial match would collide, a name is long enough that it wouldn't.
    if ((key && candidate === key) || (name && candidate.includes(name))) {
      return {
        forProjectId: project.id,
        rest: (text.slice(0, forClause.index) + text.slice(forClause.index + forClause[0].length))
          .trim(),
      };
    }
  }

  return { forProjectId: null, rest: text };
}

/** When it's needed. Only the phrasings people actually use out loud. */
function extractNeededBy(text: string, now: Date): { neededBy: Date | null; rest: string } {
  const strip = (match: RegExpExecArray) =>
    (text.slice(0, match.index) + text.slice(match.index + match[0].length)).trim();

  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate());

  const today = /\b(?:by\s+)?today\b/i.exec(text);
  if (today) return { neededBy: startOfDay(now), rest: strip(today) };

  const tomorrow = /\b(?:by\s+)?tomorrow\b/i.exec(text);
  if (tomorrow) {
    const d = startOfDay(now);
    d.setDate(d.getDate() + 1);
    return { neededBy: d, rest: strip(tomorrow) };
  }

  const weekday = new RegExp(`\\b(?:by\\s+|on\\s+)?(?:next\\s+)?(${WEEKDAYS.join('|')})\\b`, 'i').exec(
    text,
  );
  if (weekday?.[1]) {
    const target = WEEKDAYS.indexOf(weekday[1].toLowerCase());
    const d = startOfDay(now);
    // Always the NEXT one. "By Friday" said on a Friday means the coming Friday,
    // not today — nobody asks for something on the day they need it and means the
    // hour they're speaking.
    const delta = (target - d.getDay() + 7) % 7 || 7;
    d.setDate(d.getDate() + delta);
    return { neededBy: d, rest: strip(weekday) };
  }

  const inDays = /\bin\s+(\d{1,2})\s+days?\b/i.exec(text);
  if (inDays?.[1]) {
    const d = startOfDay(now);
    d.setDate(d.getDate() + Number(inDays[1]));
    return { neededBy: d, rest: strip(inDays) };
  }

  const nextWeek = /\b(?:by\s+)?next\s+week\b/i.exec(text);
  if (nextWeek) {
    const d = startOfDay(now);
    d.setDate(d.getDate() + 7);
    return { neededBy: d, rest: strip(nextWeek) };
  }

  return { neededBy: null, rest: text };
}

/** Tidy what's left into something that reads like a thing rather than a fragment. */
function cleanTitle(text: string): string {
  let out = text.trim();
  for (const pattern of LEAD_INS) out = out.replace(pattern, '');
  out = out
    .replace(/\s+/g, ' ')
    .replace(/[\s,;]+$/, '')
    .replace(/^(?:of|for|the)\s+/i, '')
    .trim();
  if (!out) return '';
  return out.charAt(0).toUpperCase() + out.slice(1);
}

export function parseRequest(
  spoken: string,
  projects: readonly ProjectHint[] = [],
  now: Date = new Date(),
): ParsedRequest {
  const source = spoken.trim().replace(/[.!]+$/, '');
  if (!source) return { title: '', quantity: null, forProjectId: null, neededBy: null };

  // Order matters. The date goes first because "by Friday" would otherwise be
  // swallowed by the "for …" clause; the project next, so its name can't be read as
  // part of what's being asked for; quantity last, on what's left.
  const date = extractNeededBy(source, now);
  const project = extractProject(date.rest, projects);
  const withoutLeadIn = (() => {
    let out = project.rest.trim();
    for (const pattern of LEAD_INS) out = out.replace(pattern, '');
    return out;
  })();
  const qty = extractQuantity(withoutLeadIn);

  return {
    title: cleanTitle(qty.rest),
    quantity: qty.quantity,
    forProjectId: project.forProjectId,
    neededBy: date.neededBy,
  };
}
