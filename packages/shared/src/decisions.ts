import { z } from 'zod';

/**
 * Decision cards: a set of things an agent asks the person to decide in chat.
 * The agent sends it once, the app keeps the person's marks, and nothing
 * changes until they apply.
 */
export const DECISION_MAX_ITEMS = 100;
/** The tool result is echoed back to the model, so the whole set stays small. */
export const DECISION_MAX_CHARS = 60_000;
export const DECISION_SKIP = 'skip';

const text = (max: number) => z.string().trim().min(1).max(max);
const id = z.string().regex(/^[A-Za-z0-9_.-]{1,60}$/);

export const DecisionChoiceSchema = z.object({
  id: id.refine(value => value !== DECISION_SKIP, 'Skip is always available; do not add it as a choice.'),
  label: text(30),
  /** What applying this choice does. `complete_task` needs the item's taskId. */
  effect: z.enum(['none', 'complete_task']).default('none'),
});
export type DecisionChoice = z.infer<typeof DecisionChoiceSchema>;

export const DecisionItemSchema = z.object({
  id,
  title: text(200),
  /** The task this is about, used by read more and by `complete_task`. */
  taskId: z.uuid().optional(),
  reason: text(300).optional(),
  /** What would be lost or is still missing. Shown on the card itself. */
  warning: text(300).optional(),
  /** Longer text for read more when there is no task. */
  detail: text(2000).optional(),
  /** The id of the choice the agent recommends. Leave out for real questions. */
  suggested: id.optional(),
  /** Saved on the task when `complete_task` is applied. */
  comment: text(600).optional(),
});
export type DecisionItem = z.infer<typeof DecisionItemSchema>;

export const DecisionGroupSchema = z.object({
  id,
  title: text(60),
  summary: text(120).optional(),
  /** The same named choices for every item in the group, most cautious first. */
  choices: z.array(DecisionChoiceSchema).min(1).max(3),
  items: z.array(DecisionItemSchema).min(1).max(DECISION_MAX_ITEMS),
});
export type DecisionGroup = z.infer<typeof DecisionGroupSchema>;

export const DecisionSetInputSchema = z.object({
  title: text(80),
  groups: z.array(DecisionGroupSchema).min(1).max(8),
});
export type DecisionSetInput = z.infer<typeof DecisionSetInputSchema>;

export const DecisionSetSchema = DecisionSetInputSchema.extend({ id: z.uuid() }).superRefine((set, context) => {
  const fail = (message: string) => context.addIssue({ code: 'custom', message });
  if (set.groups.reduce((total, group) => total + group.items.length, 0) > DECISION_MAX_ITEMS)
    fail(`Send at most ${DECISION_MAX_ITEMS} items in one set.`);
  if (JSON.stringify(set).length > DECISION_MAX_CHARS) fail('This set is too large. Shorten the text or split it.');
  if (new Set(set.groups.map(group => group.id)).size !== set.groups.length) fail('Group ids must be unique.');
  for (const group of set.groups) {
    const choices = new Set(group.choices.map(choice => choice.id));
    const needsTask = group.choices.filter(choice => choice.effect === 'complete_task').length > 0;
    if (choices.size !== group.choices.length) fail(`Choice ids must be unique in ${group.id}.`);
    if (new Set(group.items.map(item => item.id)).size !== group.items.length) fail(`Item ids must be unique in ${group.id}.`);
    for (const item of group.items) {
      if (item.suggested && !choices.has(item.suggested)) fail(`${item.id} suggests a choice its group does not offer.`);
      if (needsTask && !item.taskId) fail(`${item.id} needs a taskId because a choice completes its task.`);
    }
  }
});
export type DecisionSet = z.infer<typeof DecisionSetSchema>;

export const DecisionReceiptSchema = z.object({ type: z.literal('lucidity.decisions'), set: DecisionSetSchema });

/** Only called for successful results from Lucidity's present_decisions tool. */
export function decisionSetFromToolResult(content: unknown): DecisionSet | undefined {
  const parse = (value: unknown) => {
    const result = DecisionReceiptSchema.safeParse(value);
    return result.success ? result.data.set : undefined;
  };
  const parseText = (value: string) => {
    if (value.length > DECISION_MAX_CHARS + 1_000) return undefined;
    try { return parse(JSON.parse(value)); } catch { return undefined; }
  };
  if (typeof content === 'string') return parseText(content);
  const direct = parse(content);
  if (direct) return direct;
  if (!Array.isArray(content)) return undefined;
  for (const block of content) {
    const found = block?.type === 'text' && typeof block.text === 'string' ? parseText(block.text) : undefined;
    if (found) return found;
  }
  return undefined;
}

/** Replayed frames keep one copy of each set, in the order first seen. */
export function withDecisions(sets: DecisionSet[] = [], set: DecisionSet): DecisionSet[] {
  return sets.some(existing => existing.id === set.id) ? sets.map(existing => existing.id === set.id ? set : existing) : [...sets, set];
}

// ---- What the person has marked --------------------------------------------

export const DecisionStateSchema = z.object({
  /** itemKey to a choice id, or `skip`. */
  marks: z.record(z.string(), z.string()).default({}),
  /** Mark order, for undo. */
  history: z.array(z.string()).default([]),
  /** Items whose effect has been carried out. */
  applied: z.array(z.string()).default([]),
});
export type DecisionState = z.infer<typeof DecisionStateSchema>;
export const emptyDecisionState = (): DecisionState => ({ marks: {}, history: [], applied: [] });

export const decisionKey = (groupId: string, itemId: string) => `${groupId}/${itemId}`;

/** Mark one item. An applied item is history and cannot be re-marked. */
export function markDecision(state: DecisionState, key: string, choiceId: string): DecisionState {
  if (state.applied.includes(key)) return state;
  return { ...state, marks: { ...state.marks, [key]: choiceId }, history: [...state.history.filter(entry => entry !== key), key] };
}

export function clearDecision(state: DecisionState, key: string): DecisionState {
  if (state.applied.includes(key) || !(key in state.marks)) return state;
  const { [key]: _removed, ...marks } = state.marks;
  return { ...state, marks, history: state.history.filter(entry => entry !== key) };
}

/** Take back the latest mark in a group and return which item it was. */
export function undoDecision(state: DecisionState, groupId: string): { state: DecisionState; key?: string } {
  const key = [...state.history].reverse().find(entry => entry.startsWith(`${groupId}/`) && !state.applied.includes(entry));
  return key ? { state: clearDecision(state, key), key } : { state };
}

/** The next unmarked item at or after `from`, wrapping once. Skipped items wait for the end. */
export function nextUndecided(group: DecisionGroup, state: DecisionState, from = 0): number | undefined {
  for (let offset = 0; offset < group.items.length; offset++) {
    const index = (from + offset) % group.items.length;
    if (!(decisionKey(group.id, group.items[index]!.id) in state.marks)) return index;
  }
  return undefined;
}

export function groupProgress(group: DecisionGroup, state: DecisionState) {
  const byChoice: Record<string, number> = Object.fromEntries(group.choices.map(choice => [choice.id, 0]));
  let marked = 0, skipped = 0, applied = 0;
  for (const item of group.items) {
    const key = decisionKey(group.id, item.id);
    const mark = state.marks[key];
    if (state.applied.includes(key)) applied++;
    if (!mark) continue;
    if (mark === DECISION_SKIP) skipped++;
    else { marked++; byChoice[mark] = (byChoice[mark] ?? 0) + 1; }
  }
  return { total: group.items.length, marked, skipped, applied, left: group.items.length - marked - skipped, byChoice };
}

export interface DecisionChange {
  key: string;
  taskId: string;
  title: string;
  effect: 'complete_task';
  comment?: string;
}

/** What Apply would do now: marked choices with an effect that has not happened yet. */
export function pendingChanges(set: DecisionSet, state: DecisionState, groupId?: string): DecisionChange[] {
  return set.groups.filter(group => !groupId || group.id === groupId).flatMap(group => group.items.flatMap(item => {
    const key = decisionKey(group.id, item.id);
    const choice = group.choices.find(candidate => candidate.id === state.marks[key]);
    if (!choice || choice.effect === 'none' || !item.taskId || state.applied.includes(key)) return [];
    return [{ key, taskId: item.taskId, title: item.title, effect: choice.effect, ...(item.comment ? { comment: item.comment } : {}) }];
  }));
}

// ---- One run of questions ---------------------------------------------------
// The person sees every group as one numbered run that ends in a single Send.

export interface DecisionEntry { key: string; group: DecisionGroup; item: DecisionItem }

export const decisionEntries = (set: DecisionSet): DecisionEntry[] =>
  set.groups.flatMap(group => group.items.map(item => ({ key: decisionKey(group.id, item.id), group, item })));

/** The next unanswered entry at or after `from`, wrapping once. */
export function nextOpenEntry(entries: DecisionEntry[], state: DecisionState, from = 0): number | undefined {
  for (let offset = 0; offset < entries.length; offset++) {
    const index = (from + offset) % entries.length;
    if (!(entries[index]!.key in state.marks)) return index;
  }
  return undefined;
}

/** What the person answered. `closes` means Send will still complete a task for it. */
export function decisionAnswer(entry: DecisionEntry, state: DecisionState): { choiceId: string; label: string; closes: boolean } | undefined {
  const choiceId = state.marks[entry.key];
  if (!choiceId) return undefined;
  if (choiceId === DECISION_SKIP) return { choiceId, label: 'Skipped', closes: false };
  const choice = entry.group.choices.find(candidate => candidate.id === choiceId);
  if (!choice) return undefined;
  return { choiceId, label: choice.label, closes: choice.effect !== 'none' && !!entry.item.taskId && !state.applied.includes(entry.key) };
}

export const answeredCount = (set: DecisionSet, state: DecisionState) =>
  decisionEntries(set).filter(entry => decisionAnswer(entry, state)).length;

/** The label of the one button that sends the answers, naming exactly what it will close. */
export function decisionSendLabel(set: DecisionSet, state: DecisionState): string {
  const closing = pendingChanges(set, state).length;
  return closing ? `Send and close ${closing} ${closing === 1 ? 'task' : 'tasks'}` : 'Send answers';
}

/** A short report the person can send back to the agent after deciding. */
export function decisionReport(set: DecisionSet, state: DecisionState): string {
  const lines = [`Decisions for “${set.title}”:`];
  for (const group of set.groups) {
    const named = (mark: string) => group.items.filter(item => state.marks[decisionKey(group.id, item.id)] === mark).map(item => item.title);
    const parts = [...group.choices.map(choice => ({ label: choice.label, titles: named(choice.id) })), { label: 'Skipped', titles: named(DECISION_SKIP) }]
      .filter(part => part.titles.length);
    if (!parts.length) continue;
    lines.push(`${group.title}:`);
    for (const part of parts) lines.push(`- ${part.label} (${part.titles.length}): ${part.titles.join('; ')}`);
  }
  const done = state.applied.length;
  lines.push(done ? `${done} ${done === 1 ? 'task was' : 'tasks were'} closed from the app.` : 'No task was closed.');
  return lines.join('\n').slice(0, 20_000);
}

/** A title short enough for a composer placeholder: its reference when it has one. */
export function decisionShortTitle(title: string): string {
  const reference = /^(#\d+|[A-Z][A-Z0-9]*-\d+)(?=[\s:]|$)/.exec(title)?.[1];
  if (reference) return reference;
  const characters = [...title];
  return characters.length <= 36 ? title : `${characters.slice(0, 36).join('').trimEnd()}…`;
}

export const decisionPlaceholder = (title: string) => `Ask about ${decisionShortTitle(title).replace(/…$/, '')}…`;

/** Tell the agent which card a typed question is about. Commands and reports go as written. */
export function aboutDecision(title: string, text: string): string {
  if (!text.trim() || /^\s*[!/]/.test(text) || /^(About|Decisions for) “/.test(text)) return text;
  return `About “${title}”:\n${text}`;
}
