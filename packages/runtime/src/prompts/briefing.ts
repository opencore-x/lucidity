import { CARD_SYMBOL_NAMES, type AttentionBoardEntry, type Task, type User } from '@lucidity/shared';
import { parseCardStatement } from './cardStatement.js';
export type { AttentionBoardEntry } from '@lucidity/shared';

export interface BuildBriefingPromptInput {
  /** The person being briefed. Only name/email are read. */
  user: Pick<User, 'name' | 'email'>;
  /** Tasks due today or overdue (e.g. from `GET /api/tasks/today`). */
  tasks: Task[];
  /** Persona/system text (e.g. `loadDefaultPersona()`). */
  persona: string;
  /**
   * Reference "now" used for the date header and overdue detection. Defaults to
   * the current time; pass a fixed value for deterministic tests/snapshots.
   */
  now?: Date;
  /** Durable facts (MEMORY.md). Woven into the prompt when provided. */
  memory?: string;
  /** Bounded recent-notes digest from the notes vault. Woven in when provided. */
  notes?: string;
  /**
   * Tasks flagged important by priority, wherever they sit in the hierarchy (#320).
   *
   * Separate from `tasks` because they answer different questions — `tasks` is what's *due*,
   * this is what was *said to matter*. A flagged task often has no due date at all, and would be
   * invisible to a date-driven list even when it's the thing that should lead the board.
   */
  flagged?: Task[];
  /**
   * Also write the phone's attention board (#320) in the same turn, appended after
   * {@link BOARD_DELIMITER}. Split the result with {@link splitBriefingOutput}.
   *
   * One turn rather than two so the briefing and the board can't disagree — they're two framings
   * of one reading of the day, not two independent readings of it — and so a scheduled run stays
   * a single model call.
   */
  withBoard?: boolean;
}

/**
 * Separates the briefing from the attention board when both are written in one turn. Chosen to be
 * something a model won't emit by accident and won't be tempted to prettify.
 */
export const BOARD_DELIMITER = '===ATTENTION BOARD===';

/**
 * What the attention board should be, shared by both paths that produce one: appended after the
 * delimiter on a `withBoard` briefing, and standing alone in {@link buildAttentionBoardPrompt}
 * when the phone pulls a fresh board. One definition so the two can't drift into writing
 * different things.
 */
const BOARD_INSTRUCTION = [
  'attention boards: cards on their phone home screen, each read in about two',
  'seconds while unlocking. One or two short sentences, at most 24 words per card,',
  'set in large type. No greeting, no',
  'sign-off, no headings, no lists — just the sentences with the card styling below.',
  '',
  'Style the card for scanning: put **double stars** around one or two short key',
  'phrases (the task, count, deadline, or next action). These render with stronger contrast; the',
  'remaining words render muted. Keep most supporting words outside the stars.',
  'Cards support both light and dark mode, and the appearance can change after',
  'you write them. Mark meaning and emphasis only; the app chooses readable text',
  'and icon colors for the current theme. Never assume white text or a dark background.',
  'Add one or at most two inline icons immediately before a relevant phrase,',
  `using [icon:name]. The only supported names are: ${CARD_SYMBOL_NAMES.join(', ')}.`,
  'Use clock for time pressure, arrow for a next step, check only for completed',
  'or clear work, and flag for priority. Icons decorate words; never replace them.',
  'Do not use other Markdown, HTML, links, emoji, colors, or layout instructions.',
  'Example body: Your [icon:arrow] **next release** is close. Review the **dashboard cards** today.',
  'Use this styling only inside the card bodies, never in the notification briefing.',
  '',
  'Write one to three of them, separated by a line containing only ---, most',
  'important first. Start each with a one-word bracketed label naming what it is',
  'about, like [SHIPPING] or [MONEY]. Write a second or third only when the day',
  'genuinely has separate things pulling at them; one is the normal answer and a',
  'card nobody needs costs them a swipe.',
  '',
  'If a card is about a task in the supplied task targets, put [TASK: id] on its',
  'own line immediately after the label. Copy its exact id; never invent one.',
  'Choose the single task the person should open next. Omit the TASK line for a',
  'general observation. Never include ids in the visible sentences or briefing.',
];

/** Separates one board from the next inside the board half. */
const BOARD_SEPARATOR = /^\s*---\s*$/m;
/** Optional `[LABEL]` prefix opening a board. */
const BOARD_LABEL = /^\s*\[([^\]]{1,24})\]\s*/;
const BOARD_TASK = /^\s*\[TASK:\s*([^\]\r\n]{1,160})\]\s*/i;
/** Hard ceiling on cards, whatever the model does — the Deck is finite attention and the
 *  instruction's "one to three" is guidance the model can ignore. */
const MAX_BOARDS = 3;

/**
 * Parse the board half into individual cards.
 *
 * Deliberately forgiving: an unlabelled board keeps its text and renders under the default
 * eyebrow, and a model that ignores the separator entirely just yields one board. Nothing here
 * should be able to turn a usable board into no board.
 */
export function parseBoards(
  text: string,
  tasks: readonly Pick<Task, 'id'>[] = [],
): AttentionBoardEntry[] {
  const taskIds = new Set(tasks.map((task) => task.id));
  return text
    .split(BOARD_SEPARATOR)
    .map((chunk) => {
      const trimmed = chunk.trim();
      if (!trimmed) return null;
      const m = BOARD_TASK.test(trimmed) || /^\[icon:/i.test(trimmed)
        ? null
        : trimmed.match(BOARD_LABEL);
      let body = m ? trimmed.slice(m[0].length).trim() : trimmed;
      const target = body.match(BOARD_TASK);
      if (target) body = body.slice(target[0].length).trim();
      // A label with no body is not a card — drop it rather than render an empty one.
      const label = m?.[1]?.trim().toUpperCase();
      if (!body || (m && !label)) return null;
      const statement = parseCardStatement(body);
      if (!statement.text.trim()) return null;
      const taskId = target?.[1]?.trim();
      return {
        ...(label ? { label } : {}),
        ...statement,
        ...(taskId && taskIds.has(taskId) ? { taskId } : {}),
      };
    })
    .filter((b): b is AttentionBoardEntry => b !== null)
    .slice(0, MAX_BOARDS);
}

/**
 * Split a `withBoard` briefing run into its two outputs.
 *
 * The board is `null` when the model didn't emit the delimiter, which is treated as "no board this
 * run" rather than an error: the briefing is the load-bearing output and must survive the board
 * failing to parse. Callers should skip the push instead of pushing a half-parsed board.
 */
export function splitBriefingOutput(text: string, tasks: readonly Pick<Task, 'id'>[] = []): {
  briefing: string;
  boards: AttentionBoardEntry[];
} {
  const at = text.indexOf(BOARD_DELIMITER);
  if (at === -1) return { briefing: text.trim(), boards: [] };
  return {
    briefing: text.slice(0, at).trim(),
    boards: parseBoards(text.slice(at + BOARD_DELIMITER.length), tasks),
  };
}

export interface BriefingPrompt {
  /** Goes to `claude -p --append-system-prompt`. */
  systemPrompt: string;
  /** Goes to `claude -p "<userPrompt>"`. */
  userPrompt: string;
}

/**
 * Priority at or below which a task counts as flagged-important (1–1000, lower = more urgent).
 *
 * Shared so three things agree: what the chat prompt tells Lucid to set when you say something
 * matters, what `describeTask` marks as high priority, and what the daemon fetches for the
 * board. If they drift, a task can be "important" to one and ordinary to another.
 */
export const FLAGGED_PRIORITY_MAX = 250;

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

/** API responses serialize dates to ISO strings; tolerate Date | string | null. */
function toDate(value: Date | string | null | undefined): Date | null {
  if (value == null) return null;
  const d = value instanceof Date ? value : new Date(value);
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatDay(d: Date): string {
  return `${WEEKDAYS[d.getDay()]}, ${MONTHS[d.getMonth()]} ${d.getDate()}`;
}

function startOfDay(d: Date): Date {
  const x = new Date(d);
  x.setHours(0, 0, 0, 0);
  return x;
}

function greeting(now: Date): string {
  const h = now.getHours();
  if (h < 12) return 'Good morning';
  if (h < 18) return 'Good afternoon';
  return 'Good evening';
}

function describeTask(task: Task, today: Date): string {
  const due = toDate(task.dueDate);
  let when: string;
  if (!due) {
    when = 'no due date';
  } else if (startOfDay(due) < today) {
    when = `overdue (was due ${formatDay(due)})`;
  } else {
    when = 'due today';
  }
  // priority: 1–1000, lower = more urgent. Flag the sharp end only.
  const urgent =
    typeof task.priority === 'number' && task.priority <= FLAGGED_PRIORITY_MAX
      ? ', high priority'
      : '';
  return `- ${task.title} — ${when}${urgent}`;
}

function boardTaskTargets(input: BuildBriefingPromptInput): string[] {
  const tasks = new Map([...input.tasks, ...(input.flagged ?? [])].map((task) => [task.id, task]));
  if (!tasks.size) return [];
  return [
    '',
    'Task targets for card actions (ids are metadata, never text to read aloud):',
    ...Array.from(tasks.values(), (task) => `- [TASK: ${task.id}] ${task.title}`),
  ];
}

/**
 * Assembles the daily-briefing prompt. Pure: no I/O, no clock reads beyond the
 * optional `now`. Kept deliberately lean (one system prompt + one user prompt).
 */
export function buildBriefingPrompt(input: BuildBriefingPromptInput): BriefingPrompt {
  const { user, tasks, persona, memory, notes, withBoard } = input;
  // Anything already listed as due today is dropped from the flagged block — one task shouldn't
  // appear twice under two headings and read as two problems.
  const dueIds = new Set(tasks.map((t) => t.id));
  const flagged = (input.flagged ?? []).filter((t) => !dueIds.has(t.id));
  const now = input.now ?? new Date();
  const today = startOfDay(now);
  const name = user.name?.trim() || 'there';

  const systemPrompt = [
    persona,
    '---',
    `You are writing a daily briefing for ${name}. It will be delivered as a short`,
    'notification/message. Be concise and specific. Use only the facts in the user',
    'message — never invent tasks, counts, or dates. Plain text, no markdown headings.',
  ].join('\n');

  const lines: string[] = [];
  lines.push(`${greeting(now)}, ${name}.`);
  lines.push('');
  lines.push(`Today is ${formatDay(now)}.`);
  lines.push('');

  if (tasks.length === 0) {
    lines.push('Nothing is due today and nothing is overdue.');
  } else {
    const noun = tasks.length === 1 ? 'task' : 'tasks';
    lines.push(`${tasks.length} ${noun} due today or overdue, most urgent first:`);
    lines.push('');
    for (const task of tasks) {
      lines.push(describeTask(task, today));
    }
  }

  if (flagged.length) {
    lines.push('');
    lines.push(
      'Flagged as important — they told you these matter, regardless of when they are due:',
    );
    lines.push('');
    for (const task of flagged) {
      lines.push(describeTask(task, today));
    }
  }

  if (memory) {
    lines.push('');
    lines.push('What you remember about them:');
    lines.push(memory.trim());
  }

  if (notes) {
    lines.push('');
    lines.push('Recent notes from their vault:');
    lines.push(notes.trim());
  }

  lines.push('');
  lines.push(
    tasks.length === 0 && flagged.length === 0
      ? 'Write a brief, warm note acknowledging the clear plate. One or two sentences.'
      : 'Write the briefing: a short greeting, then call out what to focus on first and why. ' +
        (flagged.length
          ? 'Something they flagged as important outranks something merely due today. '
          : '') +
        'Two or three sentences, plus the top one or two tasks if it helps. No headings.',
  );

  if (withBoard) {
    lines.push(...boardTaskTargets(input));
    lines.push('');
    lines.push(`Then output the line ${BOARD_DELIMITER} on its own, and after it write the`);
    lines.push(...BOARD_INSTRUCTION);
  }

  return { systemPrompt, userPrompt: lines.join('\n') };
}

/**
 * Assembles a board-only prompt for a phone-initiated refresh (#320).
 *
 * Same context as a briefing, same instruction, but without the briefing itself — a pull wants
 * two sentences for a card, and making the model write a full briefing to throw the long half
 * away would be paying for output nobody reads.
 */
export function buildAttentionBoardPrompt(input: BuildBriefingPromptInput): BriefingPrompt {
  const base = buildBriefingPrompt({ ...input, withBoard: false });
  const lines = base.userPrompt.split('\n');

  // buildBriefingPrompt closes with its "write the briefing" instruction; swap that final
  // directive for the board one, keeping every line of assembled context above it.
  lines.pop();
  lines.push(...boardTaskTargets(input), '', `Write only the ${BOARD_INSTRUCTION.join('\n')}`);

  return { systemPrompt: base.systemPrompt, userPrompt: lines.join('\n') };
}
