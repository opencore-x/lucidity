import { COMMAND_DESTINATIONS, type CommandDestination, type CommandExecutableStep } from './commands.js';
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
}
export type LocalCommandStep = Extract<CommandExecutableStep, { kind: 'navigate' | 'open' }>;

/** What people call each screen besides its label. Matched after `key()`, so no "my", "the" or "screen". */
const ALIASES: Record<CommandDestination, readonly string[]> = {
  dash: ['home', 'go home', 'main'],
  search: ['task list', 'search'],
  today: ['todays tasks', 'tasks for today', 'whats due today'],
  inbox: [],
  projects: ['project list', 'list of projects'],
  milestones: ['milestone list', 'list of milestones'],
  notes: [],
  journal: ['voice journal'],
  habits: [],
  chat: ['chats', 'messages', 'direct messages', 'dms'],
  code: ['coding'],
  team: ['team', 'organizations', 'orgs'],
  notifications: ['alerts'],
  settings: ['preferences'],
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

const LEAD = new RegExp(
  '^(?:(?:i (?:want|wanna|need|would like|d like) to |lets |let me )?' +
    '(?:(?:go|take me|bring me|get me|navigate|jump|switch|head|move)(?: back)?(?: over)? (?:to|into)|' +
    'open(?: up)?|show(?: me)?|bring up|pull up|view|display|see))(?: |$)'
);
const TRAILING = /(?: (?:please|now|right now|for me|thanks|thank you))+$/;
const KIND_HINT = /^(?:(project|milestone) (.+)|(.+) (project|milestone))$/;

const DESTINATIONS = new Map<string, CommandDestination>();
for (const d of COMMAND_DESTINATIONS) {
  for (const phrase of [d.label, ...ALIASES[d.key]]) DESTINATIONS.set(key(fold(phrase)), d.key);
}

function named(context: LocalCommandContext, name: string, only?: 'project' | 'milestone'): LocalCommandStep[] {
  const pick = (list: readonly LocalCommandTarget[], kind: 'project' | 'milestone') =>
    only && only !== kind ? [] : list
      .filter((t) => key(fold(t.name)) === name)
      .map((t): LocalCommandStep => ({ kind: 'open', item: { kind, id: t.id, title: t.name } }));
  return [...pick(context.projects, 'project'), ...pick(context.milestones, 'milestone')];
}

/** One clause, carried out on the phone if it is certainly a place or a name. Null means ask Jev. */
export function resolveLocalCommand(text: string, context: LocalCommandContext): LocalCommandStep | null {
  let said = fold(normalizeInstruction(text));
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
    const found = named(context, key(hint[2] ?? hint[3]!), kind);
    if (found.length === 1) return found[0]!;
    if (found.length > 1) return null;
  }

  const items = named(context, target);
  const destination = DESTINATIONS.get(target);
  if (destination) return items.length ? null : { kind: 'navigate', destination };
  // A bare name could be the start of anything ("Lucidity" as a task title); it needs "open".
  if (!lead && !hint) return null;
  return items.length === 1 ? items[0]! : null;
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
  return step ? { step, rest: clauses.slice(1) } : null;
}

/** The reply for a step done on the phone, worded as the API words it. */
export function describeLocalStep(step: LocalCommandStep): string {
  if (step.kind === 'open') return `Opening “${step.item.title}”.`;
  return `Opening ${COMMAND_DESTINATIONS.find((d) => d.key === step.destination)?.label ?? step.destination}.`;
}
