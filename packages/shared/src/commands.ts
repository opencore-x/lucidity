import { z } from 'zod';
import { PRIORITY_MAX, PRIORITY_MIN, RECURRING_FREQUENCY_VALUES } from './constants.js';
import { RecurringReminderSchema } from './recurrence.js';

/**
 * Jev commands: one spoken or typed instruction, interpreted by the API and carried out by the
 * phone. Jev never writes anything itself. The API lists what could be meant (screens, tasks,
 * projects, dates, cleaned-up titles), Jev picks from those lists, and the client executes the
 * resulting step with the same mutations its own buttons use.
 */

/**
 * Places a command can take you. Keys match the tab catalog in `hooks/useTabSlots` where one
 * exists, so the phone can reuse the tab bar's own navigation for them.
 */
export const COMMAND_DESTINATIONS = [
  { key: 'dash', label: 'Dashboard', description: 'The Dashboard or home screen' },
  { key: 'search', label: 'Tasks', description: 'The Tasks tab: recent tasks, search and quick capture' },
  { key: 'today', label: 'Today', description: 'Today: tasks due today and overdue' },
  { key: 'inbox', label: 'Inbox', description: 'The Inbox: tasks not filed in any project' },
  { key: 'projects', label: 'Projects', description: 'The list of all projects' },
  { key: 'milestones', label: 'Milestones', description: 'The list of milestones' },
  { key: 'notes', label: 'Notes', description: 'Notes' },
  { key: 'journal', label: 'Journal', description: 'The voice journal' },
  { key: 'habits', label: 'Habits', description: 'Habits' },
  { key: 'chat', label: 'Messages', description: 'Messages: direct messages and chats with people' },
  { key: 'code', label: 'Code', description: 'The Code tab for coding with Lucid' },
  { key: 'team', label: 'Teams', description: 'Teams: organizations, standups and procurement' },
  { key: 'standups', label: 'Standups', description: 'Standups in an organization' },
  { key: 'procurement', label: 'Procurement', description: 'Procurement requests in an organization' },
  { key: 'notifications', label: 'Notifications', description: 'Notifications' },
  { key: 'settings', label: 'Settings', description: 'Settings' },
  { key: 'voice', label: 'Voice', description: 'Settings › Voice: dictation, speech recognition and spoken replies' },
  { key: 'computer', label: 'Computer', description: 'Settings › Computer: connecting your computer to Lucid' },
  { key: 'computer_settings', label: 'Computer settings', description: 'Settings for Lucid on your computer' },
  { key: 'automations', label: 'Automations', description: 'Settings › Automations: what Lucid runs on a schedule' },
  { key: 'trash', label: 'Trash', description: 'Settings › Trash: restore deleted tasks within 30 days' },
  { key: 'apple_watch', label: 'Apple Watch', description: 'Settings › Apple Watch' },
  { key: 'tab_bar', label: 'Tab bar', description: 'Settings › Tab bar: which places sit on the bar' },
  { key: 'organizations', label: 'Organizations', description: 'Settings › Organizations: create, join and manage them' },
  { key: 'api_key', label: 'API key', description: 'Settings › API key' },
  { key: 'profile', label: 'Profile', description: 'Your profile' },
  { key: 'edit_profile', label: 'Edit profile', description: 'Editing your name, handle and bio' },
  { key: 'connections', label: 'Connections', description: 'People you are connected with, and adding someone' },
  { key: 'review', label: 'Review', description: 'What Lucid inferred from the journal and habits, waiting for a yes or no' },
  { key: 'weekly_review', label: 'Week in view', description: 'A look back at the week' },
  { key: 'focus', label: 'Focus', description: 'The focus timer' },
  { key: 'card_studio', label: 'Card Studio', description: 'Choosing the cards on the Dashboard' },
  { key: 'ask_lucid', label: 'Lucid', description: 'A conversation with Lucid on your computer' },
  { key: 'plan', label: 'My day', description: 'Plan the day and review its chosen tasks and main focus' },
  { key: 'deck', label: 'Deck', description: 'The cards for habits, projects and daily summaries' },
] as const;
export type CommandDestination = (typeof COMMAND_DESTINATIONS)[number]['key'];
/**
 * The place each one sits under, so "voice settings" and "settings voice" find Voice without an
 * alias for every pair.
 */
export const DESTINATION_PARENTS: Partial<Record<CommandDestination, CommandDestination>> = {
  voice: 'settings',
  computer: 'settings',
  automations: 'settings',
  trash: 'settings',
  apple_watch: 'settings',
  tab_bar: 'settings',
  organizations: 'settings',
  api_key: 'settings',
  edit_profile: 'profile',
  connections: 'chat',
};
/** Places every organization has its own of. Going to one needs to know which organization. */
export const ORGANIZATION_DESTINATIONS: readonly CommandDestination[] = ['standups', 'procurement'];
const DESTINATION_KEYS = COMMAND_DESTINATIONS.map((d) => d.key) as [CommandDestination, ...CommandDestination[]];

const ItemKind = z.enum(['task', 'project', 'milestone']);
export type CommandItemKind = z.infer<typeof ItemKind>;

/** The task lists the phone can tell are being asked for. The API fetches and words them without Jev. */
export const COMMAND_LIST_QUESTIONS = ['today', 'tomorrow', 'week', 'overdue', 'inbox'] as const;
export type CommandListQuestion = (typeof COMMAND_LIST_QUESTIONS)[number];

/** What the screen you're looking at shows, top to bottom. What "here" and "the first one" mean. */
export const CommandScreenSchema = z.object({
  /** A destination key, or a detail screen such as `project` or `milestone`. */
  name: z.string().trim().min(1).max(40),
  title: z.string().trim().max(200).optional(),
  /** The project or milestone this screen is, so a new task said here lands here. */
  projectId: z.uuid().optional(),
  milestoneId: z.uuid().optional(),
  items: z
    .array(z.object({ kind: ItemKind, id: z.uuid(), title: z.string().max(500) }))
    .max(50),
});
export type CommandScreen = z.infer<typeof CommandScreenSchema>;

export const CommandRequestSchema = z.object({
  text: z.string().trim().min(1).max(500),
  capturedAt: z.iso.datetime({ offset: true }),
  timeZone: z
    .string()
    .min(1)
    .max(100)
    .refine((zone) => {
      try {
        new Intl.DateTimeFormat('en', { timeZone: zone });
        return true;
      } catch {
        return false;
      }
    }, 'Use an IANA timezone'),
  screen: CommandScreenSchema.optional(),
  /** Tasks earlier steps in this conversation acted on, newest first: what "it" and "that" mean. */
  recentTaskIds: z.array(z.uuid()).max(10).optional(),
  /** Already one clause of a split instruction, so the API must not split it again. */
  single: z.boolean().optional(),
  /** The phone already read which list is asked for, so there is nothing for Jev to decide. */
  list: z.enum(COMMAND_LIST_QUESTIONS).optional(),
  /** Older phones cannot execute a recurring-reminder step. */
  supportsRecurringReminders: z.boolean().optional(),
});
export type CommandRequest = z.infer<typeof CommandRequestSchema>;

const Ref = z.object({ id: z.uuid(), title: z.string() });
export type CommandRef = z.infer<typeof Ref>;
const Due = {
  dueDate: z.string().nullable(),
  dueDatePrecision: z.enum(['date', 'time']).nullable(),
  dueTimeZone: z.string().nullable(),
  /** How the date reads in a reply, "Sat, Sep 26, 2026". Null when clearing a date. */
  dueLabel: z.string().nullable(),
};
const Placement = { projectId: z.uuid().nullable(), projectName: z.string().nullable() };

/** Everything a step can be. Every step except `clarify`, `lucid` and `unclear` is directly executable. */
const ExecutableStep = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('navigate'), destination: z.enum(DESTINATION_KEYS), organizationId: z.uuid().optional() }),
  z.object({ kind: z.literal('open'), item: Ref.extend({ kind: ItemKind }) }),
  /** The previous screen, or out of the task sheet. Only the phone reads this one. */
  z.object({ kind: z.literal('back') }),
  /** The Tasks screen's search, for the words as said. Opens and changes nothing. Only the phone reads this one. */
  z.object({ kind: z.literal('search_tasks'), query: z.string().min(1).max(100) }),
  z.object({
    kind: z.literal('create_task'),
    title: z.string().min(1).max(500),
    ...Placement,
    ...Due,
    /** Set when the task was said on a milestone's screen. */
    milestoneId: z.uuid().nullable().optional(),
  }),
  z.object({ kind: z.literal('create_project'), name: z.string().min(1).max(255) }),
  z.object({ kind: z.literal('complete'), task: Ref }),
  z.object({ kind: z.literal('reopen'), task: Ref }),
  z.object({ kind: z.literal('start'), task: Ref }),
  /** Undoable: the phone holds the delete back while Undo is on screen. */
  z.object({ kind: z.literal('delete'), task: Ref }),
  z.object({ kind: z.literal('reschedule'), task: Ref, ...Due }),
  z.object({ kind: z.literal('move'), task: Ref, ...Placement }),
  /** A comment on an existing task, as the task sheet's Add Comment writes one. */
  z.object({ kind: z.literal('comment'), task: Ref, text: z.string().min(1).max(5000) }),
  /** One or more subtasks under an existing task: "add subtasks pack, book flights and call the hotel". */
  z.object({ kind: z.literal('add_subtasks'), task: Ref, titles: z.array(z.string().min(1).max(500)).min(1).max(10) }),
  z.object({ kind: z.literal('rename'), task: Ref, title: z.string().min(1).max(500) }),
  /** The statuses besides done and in progress, which have steps of their own. */
  z.object({ kind: z.literal('set_status'), task: Ref, status: z.enum(['pending', 'blocked', 'deferred']) }),
  z.object({ kind: z.literal('priority'), task: Ref, priority: z.number().int().min(PRIORITY_MIN).max(PRIORITY_MAX) }),
  /** Null stops it repeating. Repeating needs a due date, as in the task sheet. */
  z.object({ kind: z.literal('repeat'), task: Ref, frequency: z.enum(RECURRING_FREQUENCY_VALUES).nullable() }),
  /** Null removes the reminder. `reminderLabel` is how the time reads in a reply. */
  z.object({ kind: z.literal('remind'), task: Ref, reminderAt: z.string().nullable(), reminderLabel: z.string().nullable() }),
  z.object({ kind: z.literal('remind_recurring'), task: Ref, rule: RecurringReminderSchema }),
  /** Deletes every task in it too, so the phone asks first and offers archiving instead. */
  z.object({ kind: z.literal('delete_project'), project: Ref }),
  z.object({ kind: z.literal('archive_project'), project: Ref }),
  z.object({ kind: z.literal('rename_project'), project: Ref, name: z.string().min(1).max(255) }),
  /** Read out, with nothing changed: the reply is the words. */
  z.object({ kind: z.literal('read'), task: Ref, what: z.enum(['description', 'comments', 'all']) }),
  z.object({ kind: z.literal('set_milestone'), task: Ref, milestoneId: z.uuid().nullable(), milestoneName: z.string().nullable() }),
  /** A new description, added to the end of the one there when `append`; null clears it. */
  z.object({ kind: z.literal('describe'), task: Ref, description: z.string().min(1).max(10_000).nullable(), append: z.boolean() }),
  z.object({ kind: z.literal('list'), title: z.string(), tasks: z.array(Ref.extend({ due: z.string().nullable() })) }),
]);
export type CommandExecutableStep = z.infer<typeof ExecutableStep>;

export const CommandStepSchema = z.union([
  ExecutableStep,
  /** Jev was unsure which of a few things you meant. Each option is a ready step to run on tap. */
  z.object({
    kind: z.literal('clarify'),
    question: z.string(),
    options: z.array(z.object({ label: z.string(), step: ExecutableStep })).min(1).max(4),
  }),
  /** Needs thinking or conversation rather than an action: offer to hand it to Lucid. */
  z.object({ kind: z.literal('lucid') }),
  z.object({ kind: z.literal('unclear') }),
]);
export type CommandStep = z.infer<typeof CommandStepSchema>;

/**
 * What Jev made of one instruction, returned with the step so the phone can record it: each
 * call's answers as "choice@confidence" per question ("edit@0.80"), or the reason a call failed.
 */
export const CommandTraceSchema = z.object({
  calls: z.array(z.union([z.record(z.string(), z.string()), z.string()])).max(6),
  attempts: z.number().int().min(0),
  gatherMs: z.number().int().min(0),
  jevMs: z.number().int().min(0),
});
export type CommandTrace = z.infer<typeof CommandTraceSchema>;

export const CommandResponseSchema = z.object({
  step: CommandStepSchema,
  /** One short sentence describing the step, written by code rather than Jev. */
  reply: z.string(),
  /** The remaining clauses of a split instruction, to send one at a time after this step runs. */
  rest: z.array(z.string()),
  elapsedMs: z.number(),
  trace: CommandTraceSchema.optional(),
});
export type CommandResponse = z.infer<typeof CommandResponseSchema>;

/**
 * What happened to an instruction: carried out, a question back ("What should the task say?"), a
 * choice offered, not understood, handed to Chat, failed; later undone, or a choice picked.
 */
export const COMMAND_EVENT_OUTCOMES = [
  'done', 'asked', 'clarify', 'unclear', 'lucid', 'failed', 'undone', 'chose', 'handed_to_chat', 'sent', 'answered',
  'cancelled', 'blocked', 'incomplete',
] as const;
const Outcome = z.enum(COMMAND_EVENT_OUTCOMES);

/** One instruction said to Fast AI or Chat, recorded for the Fast AI review. */
export const CommandEventSchema = z.object({
  id: z.uuid(),
  mode: z.enum(['fast', 'chat']),
  heard: z.string().trim().min(1).max(500),
  handledBy: z.enum(['phone', 'jev', 'lucid']),
  did: z.string().max(32).optional(),
  reply: z.string().max(500).optional(),
  ms: z.number().int().min(0).max(86_400_000).optional(),
  screen: z.string().max(40).optional(),
  outcome: Outcome,
  detail: z.string().max(2000).optional(),
  /** Shared by every row one sentence led to; see command_events in @lucidity/db. */
  turnId: z.uuid().optional(),
  step: z.number().int().min(0).max(20).optional(),
  replyTo: z.uuid().optional(),
  rule: z.string().max(64).optional(),
  target: z.object({ kind: z.string().max(24), id: z.string().max(64).optional(), title: z.string().max(200).optional() }).optional(),
  context: z.object({
    sheetTaskId: z.uuid().optional(),
    sheetTaskTitle: z.string().max(200).optional(),
    projectId: z.uuid().optional(),
    milestoneId: z.uuid().optional(),
    screenTitle: z.string().max(200).optional(),
  }).optional(),
  jev: CommandTraceSchema.optional(),
});
export type CommandEvent = z.infer<typeof CommandEventSchema>;
export const UpdateCommandEventSchema = z.object({
  outcome: Outcome,
  detail: z.string().max(2000).optional(),
  ms: z.number().int().min(0).max(86_400_000).optional(),
});
export type UpdateCommandEvent = z.infer<typeof UpdateCommandEventSchema>;
