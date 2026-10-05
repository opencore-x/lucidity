import {
  datePhrase,
  parseQuickAdd,
  replaceToken,
  spokenTimes,
  stripQuickAdd,
  type CalendarDate,
  type ClockTime,
  type QuickAddProject,
  type QuickAddToken,
} from '@lucidity/shared/quick-add';
import { PROCUREMENT_PROJECT_KEY, spokenProject, type Project } from '@lucidity/shared';
import { splitTaskInput, taskTitleInput } from './taskInput';

/**
 * Platform-neutral half of the composer's quick add (Lucidity #459). Both TaskComposer twins
 * render chips from these; neither imports the other, so this file must not grow a twin.
 */

/** What the typist chose from a chip, laid over what the parser recognised. */
export type QuickAddChoice =
  | { kind: 'date'; date: CalendarDate; time: ClockTime | null }
  | { kind: 'project'; projectId: string; name: string };

export type QuickAddDraft = {
  title: string;
  description?: string;
  dueDate?: Date;
  projectId?: string;
  /** A date was recognised and deliberately kept as text: record "no date" as a choice. */
  noDate?: true;
};

/** Projects a new task may be filed into: not archived, not view-only, not the procurement queue. */
export function quickAddProjects(projects: readonly Project[] | undefined): QuickAddProject[] {
  return (projects ?? [])
    .filter((p) => !p.isArchived && p.userAccess !== 'view' && p.key !== PROCUREMENT_PROJECT_KEY)
    .map((p) => ({ id: p.id, name: p.name, key: p.key }));
}

export function applyChoices(
  tokens: readonly QuickAddToken[],
  choices: Readonly<Record<string, QuickAddChoice>>
): QuickAddToken[] {
  return tokens.map((token) => {
    const choice = choices[token.key];
    if (!choice || choice.kind !== token.kind) return token;
    return choice.kind === 'date'
      ? { ...token, date: choice.date, time: choice.time } as QuickAddToken
      : { ...token, projectId: choice.projectId, name: choice.name } as QuickAddToken;
  });
}

/** A due date in the device's zone. Date-only deadlines stay at local midnight, like the pickers. */
export function localDue(date: CalendarDate, time: ClockTime | null): Date {
  return new Date(date.year, date.month - 1, date.day, time?.hour ?? 0, time?.minute ?? 0, 0, 0);
}

export function calendarOf(value: Date): CalendarDate {
  return { year: value.getFullYear(), month: value.getMonth() + 1, day: value.getDate() };
}

export function clockOf(value: Date): ClockTime {
  return { hour: value.getHours(), minute: value.getMinutes() };
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/** 18:05 → "6:05 PM". Built by hand: Hermes' and Node's ICU disagree on commas and spaces. */
export function clockLabel(time: ClockTime): string {
  const hour = time.hour % 12 || 12;
  return `${hour}:${String(time.minute).padStart(2, '0')} ${time.hour < 12 ? 'AM' : 'PM'}`;
}

/** "Today", "Tomorrow", "Sun" within the week, otherwise "Sun 4 Oct"; the year only when it differs. */
export function dateChipLabel(date: CalendarDate, time: ClockTime | null, now = new Date()): string {
  const target = localDue(date, null);
  const today = localDue(calendarOf(now), null);
  const days = Math.round((target.getTime() - today.getTime()) / 86_400_000);
  const weekday = WEEKDAYS[target.getDay()]!;
  const year = date.year !== now.getFullYear() ? ` ${date.year}` : '';
  const day =
    days === 0 ? 'Today'
      : days === 1 ? 'Tomorrow'
        : days > 1 && days < 7 ? weekday
          : `${weekday} ${date.day} ${MONTHS[date.month - 1]}${year}`;
  return time ? `${day}, ${clockLabel(time)}` : day;
}

/**
 * The text with a chip's words rewritten to its new value ("Sunday" → "Monday", "#Health" →
 * "#Work"), so the field never disagrees with the chip. Null when the new words would not parse
 * back to the same value; the caller then keeps the choice as an override instead.
 */
export function rewriteForChoice(
  text: string,
  token: QuickAddToken,
  choice: QuickAddChoice,
  projects: readonly QuickAddProject[],
  now = new Date(),
  /** Words kept as text. New words matching one would be ignored too, so they can't be written. */
  ignore: readonly string[] = []
): string | null {
  if (token.end > taskTitleInput(text).length) return null;
  const next = replaceToken(
    text,
    token,
    choice.kind === 'date' ? datePhrase(choice.date, choice.time, { now }) : `#${choice.name}`
  );
  const again = parseQuickAdd(taskTitleInput(next), { now, projects: [...projects], ignore }).find((t) => t.kind === choice.kind);
  if (!again) return null;
  if (again.kind === 'project') return choice.kind === 'project' && again.projectId === choice.projectId ? next : null;
  if (choice.kind !== 'date') return null;
  const same =
    again.date.year === choice.date.year && again.date.month === choice.date.month && again.date.day === choice.date.day
    && (again.time?.hour ?? -1) === (choice.time?.hour ?? -1) && (again.time?.minute ?? -1) === (choice.time?.minute ?? -1);
  return same ? next : null;
}

/** First paragraph as the title, remaining text as description, plus recognised title fields. */
export function quickAddDraft(
  text: string,
  tokens: readonly QuickAddToken[],
  keptAsText: readonly string[] = []
): QuickAddDraft {
  const titleInput = taskTitleInput(text);
  const titleTokens = tokens.filter((token) => token.end <= titleInput.length);
  const draft: QuickAddDraft = {
    ...splitTaskInput(text),
    title: stripQuickAdd(titleInput, titleTokens),
  };
  for (const token of titleTokens) {
    if (token.kind === 'date') draft.dueDate = localDue(token.date, token.time);
    else draft.projectId = token.projectId;
  }
  const lower = titleInput.toLowerCase();
  if (!draft.dueDate && keptAsText.some((key) => key.startsWith('date:') && lower.includes(key.slice(5))))
    draft.noDate = true;
  return draft;
}

/**
 * Only the fields quick add actually set, so a screen's own defaults still apply to the rest. A
 * declined date is sent as an explicit null, which marks it as the typist's choice and keeps
 * smart capture from suggesting the date they just said no to.
 */
export function draftFields(
  draft: QuickAddDraft | undefined
): { description?: string; dueDate?: Date | null; projectId?: string } {
  return {
    ...(draft?.description ? { description: draft.description } : {}),
    ...(draft?.dueDate ? { dueDate: draft.dueDate } : draft?.noDate ? { dueDate: null } : {}),
    ...(draft?.projectId ? { projectId: draft.projectId } : {}),
  };
}

export type SpokenTask = {
  title: string;
  dueDate: Date | null;
  /** Whether the due date carries a time ("Mon, 6:00 PM") or is just a day. */
  hasTime: boolean;
  dueLabel: string | null;
  projectId: string | null;
  projectName: string | null;
  /** Set when it was said on a milestone's screen. */
  milestoneId?: string | null;
};

/**
 * A spoken task with no project goes where you are: the project on screen, and its milestone on a
 * milestone's page. A project named in the words ("to the shopping list") still wins, and so does
 * the Inbox when you ask for it.
 */
export function placeOnScreen(
  task: SpokenTask,
  heard: string,
  here: { projectId: string; projectName: string | null; milestoneId?: string | null } | null
): SpokenTask {
  if (task.projectId || !here || /\binbox\b/i.test(heard)) return task;
  return { ...task, projectId: here.projectId, projectName: here.projectName, milestoneId: here.milestoneId ?? null };
}

/**
 * A new task from spoken words, read the way the composer reads typed ones: "go for a movie on
 * monday six pm to the personal project" is "Go for a movie", due Monday 6:00 PM, in Personal.
 * Speech differs from typing in two ways handled first: times come as words ("six pm"), and a
 * project is named at the end ("to the shopping list") rather than typed as `#Shopping`.
 */
export function readSpokenTask(words: string, projects: readonly QuickAddProject[], now = new Date()): SpokenTask {
  const placed = spokenProject(words, projects);
  const text = spokenTimes(placed?.words ?? words);
  const tokens = parseQuickAdd(text, { now, projects: [...projects] });
  // Speech recognition hears "buy" as "by" ("by a new car", "by grocery online"). A title can't
  // start with "by" any other way: "by Friday" was a date and has already been taken out.
  const stripped = stripQuickAdd(text, tokens).replace(/^by\s+/i, 'buy ');
  const task: SpokenTask = {
    title: stripped.charAt(0).toUpperCase() + stripped.slice(1),
    dueDate: null,
    hasTime: false,
    dueLabel: null,
    projectId: placed?.projectId ?? null,
    projectName: placed?.projectName ?? null,
  };
  for (const token of tokens) {
    if (token.kind === 'date') {
      task.dueDate = localDue(token.date, token.time);
      task.hasTime = token.time !== null;
      task.dueLabel = dateChipLabel(token.date, token.time, now);
    } else if (!task.projectId) {
      task.projectId = token.projectId;
      task.projectName = token.name;
    }
  }
  return task;
}

/** A due date said out loud, for a task that already exists: "tomorrow at 5", "next monday". */
export function readSpokenDue(
  words: string,
  now = new Date()
): { dueDate: Date; hasTime: boolean; dueLabel: string } | null {
  const token = parseQuickAdd(spokenTimes(words), { now }).find((t) => t.kind === 'date');
  if (!token || token.kind !== 'date') return null;
  return { dueDate: localDue(token.date, token.time), hasTime: token.time !== null, dueLabel: dateChipLabel(token.date, token.time, now) };
}
