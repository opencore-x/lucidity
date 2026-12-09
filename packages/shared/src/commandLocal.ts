import { COMMAND_DESTINATIONS, DESTINATION_PARENTS, ORGANIZATION_DESTINATIONS, type CommandDestination, type CommandExecutableStep, type CommandListQuestion } from './commands.js';
import { normalizeInstruction, proposeClauses } from './commandText.js';

/**
 * Act instructions the phone carries out by itself, with no network: going to a screen, or opening
 * a project or milestone by its name. Sending "open projects" to the API and Jev took three and a
 * half seconds to do what a tap does at once.
 *
 * Deliberately narrow. The whole instruction has to be a known place or exactly one name the phone
 * already has, after the usual "take me to my ... please". Anything else, and anything that could
 * mean two things (a project called "Notes"), returns null and goes to Jev as before.
 */

/** A project or milestone the phone already has loaded. */
export interface LocalCommandTarget {
  id: string;
  name: string;
}
export interface LocalCommandContext {
  projects: readonly LocalCommandTarget[];
  milestones: readonly LocalCommandTarget[];
  /** For "Neucleosoft procurement": places each organization has its own of. */
  organizations?: readonly LocalCommandTarget[];
  /** What the screen shows, top to bottom: what "the first task" means. */
  onScreen?: readonly OnScreenItem[];
}
export interface OnScreenItem {
  kind: 'task' | 'project' | 'milestone';
  id: string;
  title: string;
}
export type LocalCommandStep = Extract<CommandExecutableStep, { kind: 'navigate' | 'open' | 'back' | 'search_tasks' }>;

/**
 * What people call each screen besides its label. Matched after `key()`, so no "my", "the" or
 * "screen", and in either number (see `otherNumber`), so "chat" also covers "chats".
 */
const ALIASES: Record<CommandDestination, readonly string[]> = {
  dash: ['home', 'go home', 'main'],
  plan: ['daily plan', 'day plan', 'plan my day'],
  deck: ['my deck'],
  search: ['task list', 'search'],
  today: ['todays tasks', 'tasks for today', 'whats due today', 'what is due today'],
  inbox: [],
  projects: ['project list', 'list of projects'],
  milestones: ['milestone list', 'list of milestones'],
  notes: [],
  journal: ['voice journal'],
  habits: [],
  chat: ['chat', 'chats', 'direct messages', 'dms'],
  code: ['coding'],
  team: ['organizations', 'orgs'],
  standups: ['stand up', 'daily standup', 'daily stand up', 'scrum'],
  procurement: ['purchase requests', 'purchase orders', 'purchases', 'procurement requests'],
  notifications: ['alerts'],
  settings: ['preferences'],
  voice: ['voice and speech', 'speech'],
  computer: ['my computer', 'my mac'],
  computer_settings: ['mac settings', 'lucid settings'],
  automations: ['schedules', 'scheduled jobs'],
  trash: ['deleted tasks', 'bin'],
  apple_watch: ['watch'],
  tab_bar: ['tab bar settings', 'bottom bar'],
  organizations: ['manage organizations'],
  api_key: ['api keys', 'api'],
  profile: ['my profile'],
  edit_profile: ['profile settings'],
  connections: ['people', 'contacts'],
  review: ['review queue', 'proposals', 'suggestions'],
  weekly_review: ['weekly review', 'week review', 'my week'],
  focus: ['focus mode', 'focus timer'],
  card_studio: ['cards', 'add cards', 'dashboard cards'],
  ask_lucid: ['ask lucid', 'lucid chat'],
};

/** Lowercase, accents and emoji gone, punctuation as spaces: "Finance 💵" is "finance". */
function fold(s: string): string {
  return s
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/['’]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

const DETERMINERS = /^(?:(?:all|of|my|the|our|your) )+/;
const SCREEN_WORDS = / (?:page|screen|tab|view|section)$/;
/** Applied to what was said and to every name alike, so "The Plan" still matches "open the plan". */
const key = (folded: string) => folded.replace(DETERMINERS, '').replace(SCREEN_WORDS, '').trim();

/**
 * The same words with the last one in the other number: "milestone" and "milestones", "category"
 * and "categories", "launch" and "launches". People say either, and speech recognition drops a plural "s" often enough
 * that "open tasks" reached the phone as "open task".
 */
function otherNumber(words: string): string {
  const i = words.lastIndexOf(' ') + 1;
  const head = words.slice(0, i);
  const last = words.slice(i);
  if (/[^aeiou]ies$/.test(last)) return head + last.slice(0, -3) + 'y';
  if (/(?:ch|sh|x|z|ss)es$/.test(last)) return head + last.slice(0, -2);
  if (/[^s]s$/.test(last)) return head + last.slice(0, -1);
  if (/[^aeiou]y$/.test(last)) return head + last.slice(0, -1) + 'ies';
  if (/(?:ch|sh|x|z|s)$/.test(last)) return head + last + 'es';
  return head + last + 's';
}

// "get to" only starts an instruction: "I need to get to work" is not asking for a screen.
const LEAD = new RegExp(
  '^(?:get to|(?:i (?:want|wanna|need|would like|d like) to |lets |let me )?' +
    '(?:(?:go|take me|bring me|get me|navigate|jump|switch|head|move)(?: back)?(?: over)? (?:to|into)|back to|' +
    'open(?: up)?|show(?: me)?|bring up|pull up|view|display|see))(?: |$)'
);
const TRAILING = /(?: (?:please|now|right now|for me|thanks|thank you))+$/;
const KIND_HINT = /^(?:(project|milestone) (.+)|(.+) (project|milestone))$/;

/**
 * Every way of naming a place. The first place to claim a phrase keeps it, most specific first: a
 * top-level place's own words, then a nested place's own words, then the pairs a nested place makes
 * with its parent's words ("voice settings", "settings voice"). So "organizations" stays the Teams
 * tab while "organization settings" is the Settings screen, and a new nested place is reachable by
 * those pairs without writing any of them.
 */
const DESTINATIONS = new Map<string, CommandDestination>();
{
  const words = (d: (typeof COMMAND_DESTINATIONS)[number]) => [d.label, ...ALIASES[d.key]];
  const claim = (phrase: string, place: CommandDestination) => {
    const k = key(fold(phrase));
    if (!DESTINATIONS.has(k)) DESTINATIONS.set(k, place);
  };
  const nested = COMMAND_DESTINATIONS.filter((d) => DESTINATION_PARENTS[d.key]);
  for (const d of COMMAND_DESTINATIONS) if (!DESTINATION_PARENTS[d.key]) for (const w of words(d)) claim(w, d.key);
  for (const d of nested) for (const w of words(d)) claim(w, d.key);
  for (const d of nested) {
    const parent = COMMAND_DESTINATIONS.find((p) => p.key === DESTINATION_PARENTS[d.key])!;
    // The other number too, as the first word of a pair: "organization settings".
    for (const w of words(d).flatMap((w) => [w, otherNumber(key(fold(w)))])) {
      for (const under of words(parent)) {
        claim(`${w} ${under}`, d.key);
        claim(`${under} ${w}`, d.key);
        claim(`${w} in ${under}`, d.key);
      }
    }
  }
}

function named(context: LocalCommandContext, name: string, only?: 'project' | 'milestone'): LocalCommandStep[] {
  const pick = (list: readonly LocalCommandTarget[], kind: 'project' | 'milestone') =>
    only && only !== kind ? [] : list
      .filter((t) => key(fold(t.name)) === name)
      .map((t): LocalCommandStep => ({ kind: 'open', item: { kind, id: t.id, title: t.name } }));
  return [...pick(context.projects, 'project'), ...pick(context.milestones, 'milestone')];
}

const BACK = /^(?:(?:please )?(?:go|take me|bring me|get me|navigate|head) )?back(?: (?:to )?(?:the )?(?:previous|last) (?:screen|page|one))?$|^(?:go |take me )?(?:to )?(?:the )?previous (?:screen|page)$/;

const ORDINAL_WORDS: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
};
// "mile" is "milestone" with its end dropped by speech recognition: "Open second Mile" went to Jev
// and took 4.1 s on 2026-09-26, the slowest turn of that window.
const ORDINAL = /^(?:the )?(first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last|\d{1,2}(?:st|nd|rd|th))(?: (task|project|milestone|mile|one|item|result)s?)?$/;
const NUMBERED = /^(task|project|milestone|mile|item|result|number)(?: number)? (\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten)$/;
/** "in it", "here", "on the screen": where the list is, which is the screen either way. */
const ON_SCREEN = / (?:in it|on it|here|in here|on (?:the|this|my) (?:screen|page|list)|in (?:the|this) (?:list|project|milestone))$/;

export interface OrdinalReference {
  /** 1-based, or the last one. */
  position: number | 'last';
  kind?: OnScreenItem['kind'];
}

/**
 * "the first task", "the second one", "task number 3", "the last project": a position in a list,
 * with or without a verb in front. Null when the words are anything more than that.
 */
export function ordinalReference(text: string): OrdinalReference | null {
  let said = fold(normalizeInstruction(text));
  const lead = LEAD.exec(said);
  if (lead) said = said.slice(lead[0].length);
  said = said.replace(TRAILING, '').replace(ON_SCREEN, '').trim();
  const kindOf = (word?: string) =>
    word === 'mile' ? 'milestone' : word === 'task' || word === 'project' || word === 'milestone' ? word : undefined;
  const ordinal = ORDINAL.exec(said);
  if (ordinal) {
    const [, which, kind] = ordinal;
    const position = which === 'last' ? 'last' : (ORDINAL_WORDS[which!] ?? parseInt(which!, 10));
    return { position, ...(kindOf(kind) ? { kind: kindOf(kind) } : {}) };
  }
  const numbered = NUMBERED.exec(said);
  if (numbered) {
    const [, kind, n] = numbered;
    return { position: ORDINAL_WORDS[n!] ?? parseInt(n!, 10), ...(kindOf(kind) ? { kind: kindOf(kind) } : {}) };
  }
  return null;
}

/** The item a reference points at among `items`, counting only the kind it names. */
export function pickByOrdinal<T>(items: readonly T[], ref: OrdinalReference): T | null {
  const pool = ref.kind ? items.filter((item) => (item as { kind?: unknown }).kind === ref.kind) : items;
  const index = ref.position === 'last' ? pool.length - 1 : ref.position - 1;
  return index >= 0 && index < pool.length ? pool[index]! : null;
}

// Only this shape. "Show me the SST task" could mean one particular task, which is Jev's to find.
const TASK_SEARCH = /^show (?:me )?the tasks? that (?:has|have) (.+?) in (?:it|them)(?:[\s,]+(?:please|now|right now|for me|thanks|thank you))*$/i;
/** Words that describe a task rather than appear in it: "that has a due date in it". */
const DESCRIBES_A_TASK = /^(?:(?:a|an|the|no|any|some|more|most|less|fewer|something|anything|nothing)\b|(?:it|this|that|them|these|those)$|(?:comments?|sub[\s-]?tasks?|descriptions?|details|attachments?|reminders?|due dates?|deadlines?|dates?|(?:(?:high|low|top|urgent|normal) )?priority)$)/i;

/**
 * The words to search tasks for in "show me the task that has SST in it", as said, so "SST" and
 * "SSD" stay different searches. Null when the words are anything else.
 */
export function taskSearchWords(text: string): string | null {
  const words = TASK_SEARCH.exec(normalizeInstruction(text))?.[1]!.replace(/^["“‘']+|["”’']+$/g, '').trim();
  if (!words || words.length > 100 || words.split(/\s+/).length > 6) return null;
  return DESCRIBES_A_TASK.test(words) ? null : words;
}

/** One clause, carried out on the phone if it is certainly a place, a name or a search. Null means ask Jev. */
export function resolveLocalCommand(text: string, context: LocalCommandContext): LocalCommandStep | null {
  let said = fold(normalizeInstruction(text));
  if (BACK.test(said.replace(TRAILING, '').trim())) return { kind: 'back' };
  const query = taskSearchWords(text);
  if (query) return { kind: 'search_tasks', query };
  const lead = LEAD.exec(said);
  if (lead) said = said.slice(lead[0].length);
  said = said.replace(TRAILING, '').trim();
  const target = key(said);
  if (!target) return null;

  // "the Lucidity project": look among projects only, then fall back to the words as a whole name
  // for a project that is actually called "Side Project".
  const hint = KIND_HINT.exec(said);
  if (hint) {
    const kind = (hint[1] ?? hint[4]) as 'project' | 'milestone';
    const name = key(hint[2] ?? hint[3]!);
    for (const form of [name, otherNumber(name)]) {
      const found = named(context, form, kind);
      if (found.length === 1) return found[0]!;
      if (found.length > 1) return null;
    }
  }

  // "Neucleosoft procurement", "standups for Neucleosoft": a place of one named organization.
  const inOrganization = organizationPlace(target, context.organizations ?? []);
  if (inOrganization) return inOrganization;

  // Exactly what was said first, then the other number, so a project called "Notes" is still
  // told apart from the Notes screen before "note" is ever read as either.
  for (const form of [target, otherNumber(target)]) {
    const items = named(context, form);
    const destination = DESTINATIONS.get(form);
    if (destination) return items.length ? null : { kind: 'navigate', destination };
    // A bare name could be the start of anything ("Lucidity" as a task title); it needs "open".
    if (items.length) return (lead || hint) && items.length === 1 ? items[0]! : null;
  }

  // "open the first task in it": the screen's own list. Needs the verb, like a bare name does.
  const ref = lead ? ordinalReference(text) : null;
  const item = ref && context.onScreen ? pickByOrdinal(context.onScreen, ref) : null;
  if (item) return { kind: 'open', item: { kind: item.kind, id: item.id, title: item.title } };
  return null;
}

/**
 * The first step of an instruction when the phone can carry it out itself, and the clauses left
 * after it, which each get the same chance in turn. `single` is a clause already split off.
 */
export function planLocally(
  text: string,
  context: LocalCommandContext,
  single = false,
): { step: LocalCommandStep; rest: string[] } | null {
  const clauses = single ? [] : proposeClauses(text);
  const step = resolveLocalCommand(clauses[0] ?? text, context);
  // A search picks nothing, so "... and mark it done" would have no task to land on here.
  if (!step || (step.kind === 'search_tasks' && clauses.length > 1)) return null;
  return { step, rest: clauses.slice(1) };
}

/** Which set of tasks the words end on, in the words each list is asked for with. */
const LIST_SETS: readonly [CommandListQuestion, string][] = [
  ['today', 'due today'],
  ['tomorrow', 'due tomorrow'],
  ['week', 'due (?:this week|in the next (?:seven|7) days)'],
  ['overdue', '(?:overdue|over due|past due)'],
  ['inbox', 'in (?:(?:my|the) )?inbox'],
];
const LIST_NOUN = '(?:tasks?|things|items|to ?dos?)';
const SOME_TASKS = `(?:all )?(?:of )?(?:(?:my|the) )?${LIST_NOUN}`;
const I_HAVE = '(?:do i have|have i got)';
const LIST_FORMS: readonly [CommandListQuestion, readonly RegExp[]][] = LIST_SETS.map(([list, set]) => [list, [
  // "what's overdue", "what is in my inbox", "what tasks do I have due this week".
  new RegExp(`^(?:what|whats|what is|what are)(?: ${SOME_TASKS})?(?: (?:is|are))?(?: there)?(?: ${I_HAVE})? ${set}$`),
  // "which" needs its noun: "which are overdue" could be about something just shown.
  new RegExp(`^which ${SOME_TASKS}(?: (?:is|are))?(?: ${I_HAVE})? ${set}$`),
  new RegExp(`^how many(?: (?:of )?(?:(?:my|the) )?${LIST_NOUN})?(?: (?:is|are))?(?: there)?(?: ${I_HAVE})? ${set}$`),
  new RegExp(`^(?:show(?: me)?|list|tell me)(?: ${SOME_TASKS}(?: (?:that|which) (?:is|are))?| (?:what|whats|what is|what are)) ${set}$`),
]]);
/** "overdue" is the one set said in front of its noun: "show my overdue tasks". */
const OVERDUE_TASKS = new RegExp(
  `^(?:(?:show(?: me)?|list|tell me|what are)(?: all)?(?: of)?(?: (?:my|the))? overdue ${LIST_NOUN}|how many overdue ${LIST_NOUN}(?: (?:${I_HAVE}|are there))?)$`,
);

/**
 * A question about which tasks are due or waiting, which needs the database but no model. Only the
 * whole of a known shape: anything narrower ("due this week in Lucidity"), another time ("next
 * week") and a bare "due Friday", which sets a date, are not these. Places are read first, so
 * "what's due today" still opens Today.
 */
export function listQuestion(text: string): CommandListQuestion | null {
  const said = fold(normalizeInstruction(text)).replace(TRAILING, '').trim();
  if (OVERDUE_TASKS.test(said)) return 'overdue';
  return LIST_FORMS.find(([, forms]) => forms.some((form) => form.test(said)))?.[0] ?? null;
}

/** As `planLocally`: the first clause when it is a list question, and the clauses after it. */
export function planListQuestion(
  text: string,
  single = false,
): { list: CommandListQuestion; text: string; rest: string[] } | null {
  const clauses = single ? [] : proposeClauses(text);
  const first = clauses[0] ?? text;
  const list = listQuestion(first);
  return list ? { list, text: first, rest: clauses.slice(1) } : null;
}

const placeOf = (words: string) => {
  const place = DESTINATIONS.get(words) ?? DESTINATIONS.get(otherNumber(words));
  return place && ORGANIZATION_DESTINATIONS.includes(place) ? place : undefined;
};

function organizationPlace(target: string, organizations: readonly LocalCommandTarget[]): LocalCommandStep | null {
  for (const org of organizations) {
    const name = key(fold(org.name));
    if (!name) continue;
    for (const prefix of [`${name} `, `${name}s `]) {
      const place = target.startsWith(prefix) ? placeOf(target.slice(prefix.length)) : undefined;
      if (place) return { kind: 'navigate', destination: place, organizationId: org.id };
    }
    const at = new RegExp(` (?:for|in|of|at|from) ${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`).exec(target);
    const place = at ? placeOf(target.slice(0, at.index)) : undefined;
    if (place) return { kind: 'navigate', destination: place, organizationId: org.id };
  }
  return null;
}

/**
 * Which organization "open procurement" means: the one named, else the one on screen (a Team page,
 * an organization's profile), else the one selected on the Team tab, else the only one there is.
 * With several and nothing to go on, the caller asks.
 */
export function organizationFor(
  step: LocalCommandStep | CommandExecutableStep,
  where: { onScreen: string | null; selected: string | null; organizations: readonly LocalCommandTarget[] },
): { step: CommandExecutableStep; organization: LocalCommandTarget } | { choose: LocalCommandTarget[] } | null {
  if (step.kind !== 'navigate' || !ORGANIZATION_DESTINATIONS.includes(step.destination)) return null;
  const known = (id: string | null | undefined) => (id ? where.organizations.find((o) => o.id === id) : undefined);
  const organization = known(step.organizationId) ?? known(where.onScreen) ?? known(where.selected)
    ?? (where.organizations.length === 1 ? where.organizations[0] : undefined);
  if (organization) return { step: { ...step, organizationId: organization.id }, organization };
  return { choose: [...where.organizations] };
}

/** The reply for a step done on the phone, worded as the API words it. */
export function describeLocalStep(step: LocalCommandStep): string {
  if (step.kind === 'back') return 'Going back.';
  if (step.kind === 'search_tasks') return `Searching tasks for “${step.query}”.`;
  if (step.kind === 'open') return `Opening “${step.item.title}”.`;
  return `Opening ${COMMAND_DESTINATIONS.find((d) => d.key === step.destination)?.label ?? step.destination}.`;
}

/**
 * Instructions that are certainly a new task: "add", "create", "capture", "remind me to", "new
 * task". Stricter than the words Jev is offered, since here nothing checks the guess: a bare
 * "new" would turn "new york trip" into "york trip".
 */
/** How a task is named once it is announced: "called X", "and call it X", ", name it X". */
const NAMING = "(?:,? (?:and )?(?:call it|calling it|called|name it|named|title it|titled|saying|that says|say|to))?";
/** "here", "in this project": the place on screen, which is where the task goes anyway. */
const HERE = "(?:here|in here|over here|(?:to|in|into|on|under|for) (?:this|the current) (?:project|list|page|screen|milestone))";
const ADD_LEAD = new RegExp(
  '^(?:(?:add|create|capture|jot down|note down)(?: (?:a|an))?(?: new)?(?: (?:task|to-?do|item|reminder))?' + `(?: ${HERE})?` + NAMING +
    '|new (?:task|to-?do|reminder)' + NAMING +
    '|(?:make|set) (?:a|an) (?:task|to-?do|reminder)' + NAMING +
    '|remind me to|remember to)(?=\\s|$)\\s*[:,\\-–]?\\s*',
  'i',
);
/**
 * What people say before "add" or "create" without changing what they ask: "let's create a new
 * task", "I want you to add ...". Only stripped in front of an add, so "I need to call mom" is
 * still left to Jev.
 */
const ADD_OPENER = /^(?:(?:so|ok|okay|alright|right)\s+)?(?:let'?s|let us|go ahead and|i(?:'d| would)? like(?: you)? to|i want(?: you)? to|i need you to|i wanna|please)\s+/i;
const NOT_A_TASK = /^(?:add|create|make|new|set up)\s+(?:(?:a|an)\s+)?(?:new\s+)?(?:project|milestone|note|habit|journal|comment|sub[\s-]?tasks?|description|details)\b/i;

/**
 * The words of a new task when the instruction is certainly one ("add buy milk tomorrow" gives
 * "buy milk tomorrow"), an empty string when it names no task at all ("add a new task"), and null
 * when it isn't an add.
 */
export function addedTaskWords(text: string): string | null {
  const said = normalizeInstruction(text).replace(/\s+/g, ' ').replace(ADD_OPENER, '');
  if (NOT_A_TASK.test(said)) return null;
  const lead = ADD_LEAD.exec(said);
  if (!lead) return null;
  const words = said.slice(lead[0].length).replace(new RegExp(`[\\s,]*\\b${HERE}$`, 'i'), '').trim();
  // "add a few tasks to this project" asks for several, not one called "Few tasks to ...".
  return SEVERAL.test(words) ? null : words;
}
const SEVERAL = /^(?:a\s+)?(?:few|some|several|multiple|couple(?:\s+of)?|more|other|\d+|two|three|four|five|ten)\s+(?:new\s+|more\s+)?(?:tasks|items|to-?dos|things|reminders)\b|^(?:tasks|items|to-?dos)\b/i;

const PLACE_WORDS = new Set(['to', 'in', 'into', 'on', 'under', 'for']);

/**
 * A project named at the end of a new task, the way it is said rather than typed: "buy milk to the
 * shopping list", "fix login in Lucidity", "call the bank for the finance project". Returns the
 * words without it. Null when no project matches, or when two do.
 */
export function spokenProject(
  words: string,
  projects: readonly LocalCommandTarget[],
): { projectId: string; projectName: string; words: string } | null {
  const parts = words.trim().split(/\s+/);
  const names = projects.map((p) => ({ p, name: key(fold(p.name)) }));
  // Longest first, so "to the shopping list" wins over "list".
  for (let i = 1; i < parts.length - 1; i++) {
    if (!PLACE_WORDS.has(fold(parts[i]!))) continue;
    const said = key(fold(parts.slice(i + 1).join(' ')));
    const forms = new Set([said, otherNumber(said)]);
    const bare = said.replace(/ (?:project|list)$/, '');
    if (bare !== said) [bare, otherNumber(bare)].forEach((f) => forms.add(f));
    const found = [...new Map(names.filter((n) => forms.has(n.name)).map((n) => [n.p.id, n.p])).values()];
    if (found.length > 1) return null;
    if (found.length === 1) return { projectId: found[0]!.id, projectName: found[0]!.name, words: parts.slice(0, i).join(' ') };
  }
  return null;
}

/** Said on its own, these close Act. Anything longer ("stop the timer task") is an instruction. */
const DISMISSALS = new Set([
  'done', 'im done', 'i am done', 'all done', 'thats all', 'thats it', 'thats everything',
  'stop', 'stop listening', 'close', 'close it', 'cancel', 'never mind', 'nevermind', 'forget it',
  'bye', 'bye bye', 'goodbye', 'good bye', 'see you', 'thanks', 'thank you', 'no thanks',
  'no thank you', 'nothing', 'nothing else', 'exit', 'dismiss', 'go away', 'quit',
]);
const DISMISSAL_OPENER = /^(?:ok|okay|alright|all right|great|cool|perfect|fine|no|nope)\s+/;
const DISMISSAL_CLOSER = /\s+(?:thanks|thank you|bye|for now|jev|lucid)$/;

/** Whether what was said means "I'm finished with Act" rather than an instruction. */
export function isDismissal(text: string): boolean {
  const said = fold(text);
  if (DISMISSALS.has(said)) return true;
  const core = said.replace(DISMISSAL_OPENER, '').replace(DISMISSAL_CLOSER, '').replace(DISMISSAL_CLOSER, '').trim();
  return DISMISSALS.has(core);
}

/** A change to the task that's open, said without naming it: "make it due Friday", "mark it done". */
export type TaskEdit =
  | { kind: 'due'; words: string }
  | { kind: 'clearDue' }
  | { kind: 'move'; projectId: string | null; projectName: string | null }
  | { kind: 'status'; status: 'complete' | 'reopen' | 'start' | 'blocked' | 'deferred' | 'pending' }
  | { kind: 'priority'; priority: number }
  | { kind: 'delete' }
  /** Out of the task sheet. */
  | { kind: 'close' }
  /** Empty text: nothing was said after "add a comment", so ask what it should say. */
  | { kind: 'comment'; text: string }
  /** No titles: ask for one. */
  | { kind: 'subtasks'; titles: string[] }
  /** Empty title: ask for one. */
  | { kind: 'rename'; title: string }
  /**
   * `add` appends to a description that exists and writes one that doesn't; `set` replaces it;
   * `append` always adds to the end. Empty text: ask for it.
   */
  | { kind: 'describe'; text: string; mode: 'add' | 'set' | 'append' }
  | { kind: 'clearDescription' }
  /** Null stops it repeating. */
  | { kind: 'repeat'; frequency: 'daily' | 'weekly' | 'monthly' | 'yearly' | null }
  /** When, as words for the caller to read; empty asks. */
  | { kind: 'remind'; words: string }
  | { kind: 'clearReminder' }
  /** A milestone by the words it was called, looked up in the task's own project. Null takes it out of one. */
  | { kind: 'milestone'; name: string | null }
  /**
   * Read out the description, the comments, or the task itself. `position` is a task counted on
   * the screen ("the description of the first task"), for when none is open.
   */
  | { kind: 'read'; what: 'description' | 'comments' | 'all'; position?: number | 'last' };

const THIS = '(?:this task|this one|the task|it|this|that)';
const CLEAR_DUE = new RegExp(`^(?:remove|clear|delete|drop|take off|get rid of)(?: ${THIS}s?)? (?:the |its )?(?:due date|deadline|date)$`);
const DELETE_THIS = new RegExp(`^(?:delete|remove|trash|bin|get rid of) ${THIS}$`);
// "Close the task" said over an open sheet means the sheet: it completed a task on 2026-09-26.
const SHEET = `(?:${THIS}|the sheet|this sheet|the details)`;
const CLOSE_THIS = new RegExp(`^(?:(?:close|dismiss|hide|shut) ${SHEET}|(?:close|shut) ${SHEET} down)$`);
const COMPLETE_THIS = new RegExp(`^(?:(?:complete|finish|tick off) ${THIS}|tick ${THIS} off|(?:mark|set) ${THIS} (?:as )?(?:done|complete|completed|finished)|(?:its|this is|thats) done)$`);
// Not "show it again": that asks to see the task, and this changes its status.
const REOPEN_THIS = new RegExp(`^(?:reopen(?: ${THIS})?|open(?: ${THIS})? again|(?:mark|set) ${THIS} (?:as )?(?:not done|incomplete|open|undone))$`);
const START_THIS = new RegExp(`^(?:(?:start|begin)(?: working on)? ${THIS}|(?:mark|set) ${THIS} (?:as )?(?:in progress|started))$`);
const BLOCKED_THIS = new RegExp(`^(?:(?:mark|set|flag) ${THIS} (?:as )?blocked|block ${THIS}|(?:${THIS} is|its) blocked)$`);
const DEFERRED_THIS = new RegExp(`^(?:defer ${THIS}|(?:mark|set) ${THIS} (?:as )?deferred|put ${THIS} on hold|(?:${THIS} is|its) (?:deferred|on hold))$`);
const PENDING_THIS = new RegExp(`^(?:unblock ${THIS}|(?:mark|set) ${THIS} (?:as )?(?:pending|not started|to do|todo)|(?:stop working on|pause) ${THIS}|take ${THIS} off hold)$`);

const FREQUENCY = '(daily|weekly|monthly|yearly|annually|(?:every|each) (?:day|week|month|year))';
const REPEAT_THIS = [
  new RegExp(`^(?:(?:make|set|have) ${THIS} (?:to )?|${THIS} (?:(?:should|will) )?)?(?:repeat|recur|repeats|recurs|repeating|recurring)(?: ${THIS})? ${FREQUENCY}$`),
  new RegExp(`^(?:make|set) ${THIS} (?:to )?(?:a )?(?:recurring |repeating )?${FREQUENCY}(?: task| thing)?$`),
  new RegExp(`^set (?:the )?(?:repeat|recurrence) to ${FREQUENCY}$`),
];
const STOP_REPEAT = new RegExp(`^(?:(?:stop|dont|do not) (?:make ${THIS} )?(?:repeat|recur)(?:ing)?(?: ${THIS})?|(?:remove|clear|turn off|cancel) (?:the )?(?:repeat|recurrence|recurring)|(?:make|set) ${THIS} (?:not repeat|non recurring|a one off(?: task)?|one off)|no repeat|set (?:the )?repeat to never)$`);
function frequencyOf(words: string): 'daily' | 'weekly' | 'monthly' | 'yearly' {
  if (/day|daily/.test(words)) return 'daily';
  if (/week/.test(words)) return 'weekly';
  if (/month/.test(words)) return 'monthly';
  return 'yearly';
}
/** "remind me to ..." is a new task, so a reminder needs anything but "to" after it. */
const REMIND_THIS = new RegExp(`^(?:remind me(?: about ${THIS})?|(?:set|add|put|create)(?: a| an)? reminder(?: (?:on|for) ${THIS})?|(?:change|move|update|set) (?:the |my )?reminder(?: (?:on|for) ${THIS})?(?: to)?)(?: (?!to )(.+))?$`);
const CLEAR_REMINDER = new RegExp(`^(?:(?:remove|clear|delete|cancel|turn off) (?:the |my |its )?reminder(?: (?:on|for|from) ${THIS})?|(?:dont|do not) remind me(?: about ${THIS})?|no reminder)$`);
const MILESTONE_THIS = [
  new RegExp(`^(?:move|add|put|file|assign|attach)(?: ${THIS})? (?:to|into|in|under|on) (?:the |my )?(?:milestone (.+)|(.+) milestone)$`),
  new RegExp(`^(?:set|change) (?:the |its )?milestone(?: of ${THIS})? to (?:the )?(.+?)(?: milestone)?$`),
];
const CLEAR_MILESTONE = new RegExp(`^(?:(?:remove|take) ${THIS} (?:out of|from|off) (?:the |its )?milestone|(?:remove|clear) (?:the |its )?milestone|no milestone)$`);

const ON_SCREEN_TASK = '(?:the |this )?(first|second|third|fourth|fifth|last) (?:task|one)';
const READ_FIELD = new RegExp(`^(?:read|tell me|what is|whats|what are|show me|say)(?: out)?(?: me)?(?: the| its)? (description|details|comments?)(?: (?:of|on|for|in) (?:${THIS}|${ON_SCREEN_TASK}))?(?: out)?$`);
const READ_TASK = new RegExp(`^(?:read(?: out)?(?: me)? (?:${THIS}|${ON_SCREEN_TASK})(?: out| to me)?|what does ${THIS} say|whats (?:in |on )?${THIS})$`);

/**
 * The one item in `list` called `words` as people say names: without "the" or emoji, in either
 * number. Null when none is, or when two are.
 */
export function namedTarget<T extends LocalCommandTarget>(list: readonly T[], words: string): T | null {
  const said = key(fold(words));
  const forms = new Set([said, otherNumber(said)]);
  const found = list.filter((t) => forms.has(key(fold(t.name))));
  return found.length === 1 ? found[0]! : null;
}

/**
 * Priority by name, on the task sheet's slider: 100 to 1000 in steps of 100, lower first. Nothing
 * else in the app names these levels; the numbers are where each word lands on that slider.
 */
const PRIORITY_LEVELS: Record<string, number> = {
  urgent: 100, critical: 100, highest: 100, top: 100, 'very high': 100,
  high: 200, important: 200,
  medium: 500, normal: 500, default: 500, average: 500,
  low: 800,
  lowest: 1000, 'very low': 1000,
};
const LEVEL_WORDS = Object.keys(PRIORITY_LEVELS).sort((a, b) => b.length - a.length).join('|');
const LEVEL_NUMBER = '\\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten';
const PRIORITY_THIS = [
  // A number needs the word "priority" next to it: "make it 5" could be a time.
  new RegExp(`^(?:set|change|make|update|put|give ${THIS})(?: the| its| a)? priority(?: of ${THIS})?(?: to| at| as| of)? (${LEVEL_WORDS}|${LEVEL_NUMBER})$`),
  new RegExp(`^(?:make|mark|set|flag|put|give) ${THIS} (?:to |as |at )?(?:a |an )?(?:(${LEVEL_WORDS})(?: priority)?|(${LEVEL_NUMBER}) priority|priority (${LEVEL_WORDS}|${LEVEL_NUMBER}))$`),
  new RegExp(`^(?:${THIS} is|its) (?:a |an )?(?:(${LEVEL_WORDS})(?: priority)?|(${LEVEL_NUMBER}) priority)$`),
  new RegExp(`^(?:a |an )?(?:(${LEVEL_WORDS}|${LEVEL_NUMBER}) priority|priority (${LEVEL_WORDS}|${LEVEL_NUMBER}))$`),
];
/** 1 to 10 are steps of the slider ("priority 3" is 300); larger numbers are the value itself. */
function priorityOf(said: string): number | null {
  const level = PRIORITY_LEVELS[said];
  if (level) return level;
  const n = ORDINAL_WORDS[said] ?? parseInt(said, 10);
  if (!Number.isFinite(n) || n < 1) return null;
  const value = n <= 10 ? n * 100 : n;
  return value <= 1000 ? value : null;
}
const MOVE_THIS = new RegExp(`^(?:move|add|put|file|send|shift)(?: ${THIS})? (?:to|into|in|under) (?:the |my )?(?:projects? )?(.+)$`);
const DUE_THIS = new RegExp(
  `^(?:(?:add|set|put|give ${THIS}|change|update|make)(?: a| the| its)? (?:due date|deadline|due|date)|(?:make|set) ${THIS} due|(?:its|this is|make it|it is) due|due|reschedule(?: ${THIS})?|postpone(?: ${THIS})?|(?:move|push|shift) ${THIS}(?: back)?)(?: (?:to|for|as|on|by|till|until|at))?(?: (.+))?$`,
);

/**
 * Where the words of a comment or subtask begin, read from what was said rather than folded, so
 * they keep their capitals and punctuation: "saying", "that", a colon, or nothing at all.
 */
const ON_THIS = String.raw`(?:\s+(?:on|to|for|under|in)\s+${THIS})?`;
// A bare space before the words, unless what follows names another task ("add a comment to car
// wash saying ..."): that one is Jev's to find, not the open task's.
const SAYING = String.raw`(?:\s*[:,\-–]\s*|\s+(?:saying|that says|which says|says|reading|that reads|that)\b[\s:,]*|\s+(?!(?:to|on|for|in|under|about|of)\s)|$)`;
const COMMENT = new RegExp(String.raw`^(?:(?:add|leave|post|write|put|make|drop)\s+(?:a\s+|an\s+)?(?:new\s+|quick\s+)?comment|comment)${ON_THIS}${SAYING}(.*)$`, 'i');
const DESCRIPTION = String.raw`(?:the\s+|its\s+)?(?:description|details)`;
const DESCRIBE_APPEND = new RegExp(String.raw`^(?:add|append|put|write)\s+(?:this\s+)?(?:to|onto|in|into)\s+${DESCRIPTION}${ON_THIS}${SAYING}(.*)$`, 'i');
const DESCRIBE_APPEND_AFTER = new RegExp(String.raw`^(?:add|append)\s+(.+?)\s+to\s+${DESCRIPTION}$`, 'i');
const DESCRIBE_ADD = new RegExp(String.raw`^(?:(?:add|write|put|give\s+it)\s+(?:a\s+|an\s+|the\s+|some\s+)?(?:new\s+)?(?:description|details)|description)${ON_THIS}${SAYING}(.*)$`, 'i');
const DESCRIBE_SET = new RegExp(String.raw`^(?:set|change|update|replace|edit|rewrite)\s+${DESCRIPTION}(?:\s+(?:of|on|for)\s+${THIS})?(?:\s+(?:to|as|with))?${SAYING}(.*)$`, 'i');
const CLEAR_DESCRIPTION = new RegExp(String.raw`^(?:remove|clear|delete|erase|wipe)\s+${DESCRIPTION}(?:\s+(?:of|on|from)\s+${THIS})?$`, 'i');
const RENAME = new RegExp(String.raw`^(?:rename(?:\s+${THIS})?(?:\s+(?:to|as))?|(?:change|update|set|edit|fix)\s+(?:the\s+|its\s+)?(?:title|name)(?:\s+(?:of\s+)?${THIS})?(?:\s+(?:to|as))?|(?:call|retitle|title)\s+(?:this\s+task|this|it)(?:\s+(?:to|as))?)${SAYING}(.*)$`, 'i');
const RENAME_OWN = new RegExp(String.raw`^rename\s+(?:${THIS}\b|to\b|as\b)`, 'i');
const SUBTASK = new RegExp(String.raw`^(?:(?:add|create|make|new|put)\s+)?(?:a\s+|an\s+|some\s+)?(?:new\s+)?sub[\s-]?task(s)?${ON_THIS}(?:\s*[:,\-–]\s*|\s+(?:called|named|saying|titled|to)\b[\s:,]*|\s+|$)(.*)$`, 'i');

/** Said words as a title or a comment: trimmed, with a capital first letter. */
function spoken(words: string): string {
  const t = words.replace(/^[\s,;:\-–]+|[\s,;:\-–]+$/g, '');
  return t ? t[0]!.toUpperCase() + t.slice(1) : '';
}

/**
 * What an instruction changes about the task that's open, when it doesn't name another one. Null
 * when it isn't one of these, or names a project that doesn't exist; that goes to Jev as before.
 * Dates come back as words for the caller to read (`due` with empty words: "add a due date").
 */
export function taskEdit(
  text: string,
  projects: readonly LocalCommandTarget[],
  milestones: readonly LocalCommandTarget[] = [],
): TaskEdit | null {
  const raw = normalizeInstruction(text);
  const comment = COMMENT.exec(raw);
  if (comment) return { kind: 'comment', text: spoken(comment[1] ?? '') };
  const subtask = SUBTASK.exec(raw);
  if (subtask) {
    // "add subtasks pack, book flights and call the hotel" is three; a single subtask keeps its "and".
    const words = subtask[2] ?? '';
    // "add a subtask to car wash: buy soap" names the parent; "to call the bank" is the subtask.
    if (/sub[\s-]?tasks?\s+to\s/i.test(raw) && /:|\bsaying\b/i.test(words)) return null;
    const titles = (subtask[1] ? words.split(/\s*,\s*(?:and\s+)?|\s+and\s+/i) : [words]).map(spoken).filter(Boolean);
    return { kind: 'subtasks', titles: titles.slice(0, 10) };
  }
  if (CLEAR_DESCRIPTION.test(raw)) return { kind: 'clearDescription' };
  const append = DESCRIBE_APPEND.exec(raw) ?? DESCRIBE_APPEND_AFTER.exec(raw);
  if (append) return { kind: 'describe', text: spoken(append[1] ?? ''), mode: 'append' };
  const set = DESCRIBE_SET.exec(raw);
  if (set) return { kind: 'describe', text: spoken(set[1] ?? ''), mode: 'set' };
  const add = DESCRIBE_ADD.exec(raw);
  if (add) return { kind: 'describe', text: spoken(add[1] ?? ''), mode: 'add' };
  const rename = RENAME.exec(raw);
  if (rename) {
    // "rename car wash to wash the car" names the task being renamed: Jev's to find.
    const another = /^rename\s/i.test(raw) && !RENAME_OWN.test(raw) && /\s(?:to|as)\s/i.test(rename[1] ?? '');
    return another ? null : { kind: 'rename', title: spoken(rename[1] ?? '') };
  }
  const said = fold(raw).replace(TRAILING, '').trim();
  if (CLEAR_DUE.test(said)) return { kind: 'clearDue' };
  if (DELETE_THIS.test(said)) return { kind: 'delete' };
  if (CLOSE_THIS.test(said)) return { kind: 'close' };
  if (COMPLETE_THIS.test(said)) return { kind: 'status', status: 'complete' };
  if (REOPEN_THIS.test(said)) return { kind: 'status', status: 'reopen' };
  if (START_THIS.test(said)) return { kind: 'status', status: 'start' };
  if (BLOCKED_THIS.test(said)) return { kind: 'status', status: 'blocked' };
  if (DEFERRED_THIS.test(said)) return { kind: 'status', status: 'deferred' };
  if (PENDING_THIS.test(said)) return { kind: 'status', status: 'pending' };
  for (const form of PRIORITY_THIS) {
    const m = form.exec(said);
    const words = m?.slice(1).find(Boolean);
    const priority = words ? priorityOf(words) : null;
    if (priority) return { kind: 'priority', priority };
  }
  if (STOP_REPEAT.test(said)) return { kind: 'repeat', frequency: null };
  for (const form of REPEAT_THIS) {
    const m = form.exec(said);
    if (m) return { kind: 'repeat', frequency: frequencyOf(m[1]!) };
  }
  if (CLEAR_REMINDER.test(said)) return { kind: 'clearReminder' };
  const remind = REMIND_THIS.exec(said);
  if (remind) return { kind: 'remind', words: (remind[1] ?? '').trim() };
  const readField = READ_FIELD.exec(said);
  const readTask = readField ? null : READ_TASK.exec(said);
  if (readField || readTask) {
    const what = readField ? (readField[1]!.startsWith('comment') ? 'comments' : 'description') : 'all';
    const which = readField ? readField[2] : readTask![1];
    const position = which === 'last' ? 'last' : which ? ORDINAL_WORDS[which] : undefined;
    return { kind: 'read', what, ...(position ? { position } : {}) };
  }
  if (CLEAR_MILESTONE.test(said)) return { kind: 'milestone', name: null };
  for (const form of MILESTONE_THIS) {
    const m = form.exec(said);
    const name = m?.slice(1).find(Boolean);
    if (name) return { kind: 'milestone', name };
  }
  // "move it to Lucidity" is a project, "move it to tomorrow" a date: a project name decides.
  const move = MOVE_THIS.exec(said);
  if (move) {
    // The whole name first ("Shopping List"), then without a trailing "project" or "list".
    const whole = key(move[1]!);
    const bare = whole.replace(/ (?:project|list)$/, '');
    if (bare === 'inbox') return { kind: 'move', projectId: null, projectName: null };
    const forms = [whole, otherNumber(whole), bare, otherNumber(bare)];
    const found = forms.flatMap((form) => projects.filter((p) => key(fold(p.name)) === form));
    const unique = [...new Map(found.map((p) => [p.id, p])).values()];
    if (unique.length === 1) return { kind: 'move', projectId: unique[0]!.id, projectName: unique[0]!.name };
    // Not a project, but a milestone: "move it to Q3 launch".
    if (!unique.length && namedTarget(milestones, move[1]!)) return { kind: 'milestone', name: move[1]! };
    // "the moon project" is a project that doesn't exist, not a date.
    if (unique.length > 1 || bare !== whole) return null;
  }
  const due = DUE_THIS.exec(said);
  if (due) return { kind: 'due', words: (due[1] ?? '').trim() };
  return null;
}

/**
 * A change to a whole project: by name, or "this project" on the project's own screen. `project`
 * is null when none is called that (with `name` as said), or when no name was given (empty `name`).
 */
export type ProjectEdit =
  | { kind: 'deleteProject' | 'archiveProject'; project: LocalCommandTarget | null; name: string }
  | { kind: 'renameProject'; project: LocalCommandTarget | null; name: string; to: string };

// Groups: 1 "this"/"a" before "project", 2 a name after it, 3 a name before it.
const PROJECT_REF = String.raw`(?:(?:the|my)\s+)?(?:(this|that|a|the|my)\s+project|project\s+(.+?)|(.+?)\s+project)`;
const DELETE_PROJECT = new RegExp(String.raw`^(?:delete|remove|trash|get rid of)\s+${PROJECT_REF}$`, 'i');
const ARCHIVE_PROJECT = new RegExp(String.raw`^archive\s+(?:${PROJECT_REF}|(?:(?:the|my)\s+)?(.+))$`, 'i');
const RENAME_PROJECT = new RegExp(String.raw`^rename\s+${PROJECT_REF}\s+(?:to|as)\s+(.+)$`, 'i');

export function projectEdit(
  text: string,
  projects: readonly LocalCommandTarget[],
  here: LocalCommandTarget | null = null,
): ProjectEdit | null {
  const raw = normalizeInstruction(text);
  const which = (named: string | undefined, pronoun: string | undefined): { project: LocalCommandTarget | null; name: string } => {
    // "archive it" on a project's screen: the same as "this project".
    if (named && /^(?:it|this|that)$/i.test(named.trim())) return which(undefined, 'this');
    if (named) return { project: namedTarget(projects, named), name: named.trim() };
    // "this project" is the one on screen; "a project" names none.
    if (pronoun && /^(?:this|that)$/i.test(pronoun) && here) return { project: here, name: here.name };
    return { project: null, name: '' };
  };
  const rename = RENAME_PROJECT.exec(raw);
  if (rename) return { kind: 'renameProject', ...which(rename[2] ?? rename[3], rename[1]), to: spoken(rename[4]!) };
  const del = DELETE_PROJECT.exec(raw);
  if (del) return { kind: 'deleteProject', ...which(del[2] ?? del[3], del[1]) };
  const archive = ARCHIVE_PROJECT.exec(raw);
  if (archive) return { kind: 'archiveProject', ...which(archive[2] ?? archive[3] ?? archive[4], archive[1]) };
  return null;
}

const YES = new Set(['yes', 'yeah', 'yep', 'yup', 'sure', 'ok', 'okay', 'confirm', 'do it', 'go ahead', 'yes please', 'please do']);
/**
 * Which offered choice a spoken answer picks, besides by position: "yes" takes the first, and a
 * word that starts exactly one choice's label ("archive", "delete it") takes that one.
 */
export function choiceBySaying(labels: readonly string[], text: string): number | null {
  const said = fold(normalizeInstruction(text)).replace(TRAILING, '').trim();
  if (YES.has(said)) return labels.length ? 0 : null;
  const verb = said.split(' ')[0];
  if (!verb || said.split(' ').length > 3) return null;
  const hits = labels.map((l, i) => (fold(l).split(' ')[0] === verb ? i : -1)).filter((i) => i >= 0);
  return hits.length === 1 ? hits[0]! : null;
}

/** A question Fast AI asked about a task ("What should the comment say?"), answered next. */
export type TaskEditQuestion = 'due' | 'comment' | 'subtask' | 'title' | 'description' | 'newDescription' | 'reminder';

/** The next words, read as the answer to `question` rather than as an instruction. */
export function answerTo(question: TaskEditQuestion, text: string): TaskEdit {
  const words = normalizeInstruction(text);
  switch (question) {
    case 'due': return { kind: 'due', words };
    case 'comment': return { kind: 'comment', text: spoken(words) };
    case 'subtask': return { kind: 'subtasks', titles: [spoken(words)] };
    case 'title': return { kind: 'rename', title: spoken(words) };
    case 'description': return { kind: 'describe', text: spoken(words), mode: 'add' };
    case 'newDescription': return { kind: 'describe', text: spoken(words), mode: 'set' };
    case 'reminder': return { kind: 'remind', words };
  }
}

/**
 * Edits Jev can't carry out, so only the phone can, and only to a task it knows. With no task
 * open they must not go to Jev, which reads "add a comment ..." as a new task called "Comment ...".
 */
export function phoneOnlyEdit(edit: TaskEdit): boolean {
  if (edit.kind === 'status') return ['blocked', 'deferred', 'pending'].includes(edit.status);
  return !['due', 'clearDue', 'move', 'delete'].includes(edit.kind);
}

/** A priority named anywhere in an instruction ("mark car wash as high priority"), for Jev's steps. */
export function priorityIn(text: string): number | null {
  const said = fold(normalizeInstruction(text));
  const m = new RegExp(`(?:^| )(?:priority (?:of |to |at |as )?(${LEVEL_WORDS}|${LEVEL_NUMBER})|(${LEVEL_WORDS}|${LEVEL_NUMBER}) priority|(urgent|critical|important))(?: |$)`).exec(said);
  const words = m?.slice(1).find(Boolean);
  return words ? priorityOf(words) : null;
}

/**
 * How often an instruction says a task repeats, from anywhere in it: null when it says to stop,
 * undefined when it says neither.
 */
export function frequencyIn(text: string): 'daily' | 'weekly' | 'monthly' | 'yearly' | null | undefined {
  const said = fold(normalizeInstruction(text));
  if (/\b(?:stop|dont|do not|no longer|never|not)\b.*\b(?:repeat|recur)|\b(?:remove|clear|cancel|turn off)\b.*\b(?:repeat|recurrence)/.test(said)) return null;
  const m = new RegExp(`(?:^| )${FREQUENCY}(?: |$)`).exec(said);
  return m ? frequencyOf(m[1]!) : undefined;
}

/**
 * Words that start an edit of an existing task ("add a comment ...", "add subtasks ..."), which
 * must never become a new task whoever read them.
 */
export function isTaskEditPhrase(text: string): boolean {
  const said = normalizeInstruction(text).replace(ADD_OPENER, '');
  return /^(?:(?:add|leave|post|write|put|create|make|new)\s+(?:a\s+|an\s+|some\s+)?(?:new\s+)?(?:comment|sub[\s-]?tasks?|description|details)|comment)\b/i.test(said);
}

/** How a priority reads in a reply: "high priority", or "priority 300" between the named levels. */
export function priorityLabel(priority: number): string {
  const names: Record<number, string> = { 100: 'top priority', 200: 'high priority', 500: 'normal priority', 800: 'low priority', 1000: 'lowest priority' };
  return names[priority] ?? `priority ${priority}`;
}
