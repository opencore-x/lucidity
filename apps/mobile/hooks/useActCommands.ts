import * as React from 'react';
import { usePathname, useRouter, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import {
  COMMAND_DESTINATIONS,
  addedTaskWords,
  answerTo,
  choiceBySaying,
  describeLocalStep,
  isTaskEditPhrase,
  namedTarget,
  taskEdit,
  normalizeInstruction,
  ordinalReference,
  organizationFor,
  phoneOnlyEdit,
  pickByOrdinal,
  planListQuestion,
  planLocally,
  priorityLabel,
  readRelativeReminder,
  relativeReminderLabel,
  projectEdit,
  repairNames,
  proposeClauses,
  taskSearchWords,
  type CommandDestination,
  type CommandExecutableStep,
  type CommandResponse,
  type CommandEvent,
  type CommandStep,
  type Comment,
  type LocalCommandContext,
  type Milestone,
  type Organization,
  type Project,
  type Task,
  type ProjectEdit,
  type TaskEdit,
  type TaskEditQuestion,
} from '@lucidity/shared';
import { AI_CONSENT_REQUIRED } from '@lucidity/shared';
import { uuidv7 } from 'uuidv7';
import { commandEventsApi } from '@/api/commandEvents';
import { commentsApi } from '@/api/comments';
import { commandsApi } from '@/api/commands';
import { ApiError } from '@/api/client';
import { askAiConsent } from '@/hooks/useAiConsent';
import { milestonesApi } from '@/api/milestones';
import { projectsApi } from '@/api/projects';
import { AuthSessionChangedError } from '@/lib/auth/requestSession';
import { tasksApi } from '@/api/tasks';
import { findTask, invalidateTasks } from '@/hooks/taskCache';
import { useCommandOrganizationStore, useCommandScreenStore } from '@/hooks/useCommandScreen';
import { useTeamsStore } from '@/stores/teamsStore';
import { useCreateComment, useDeleteComment } from '@/hooks/useComments';
import { useCreateProject, useDeleteProject, useUpdateProject } from '@/hooks/useProjects';
import { projectTaskCounts, useCreateTask, useDeleteTask, useToggleTask, useUpdateTask } from '@/hooks/useTasks';
import { useUndoableDeleteTask } from '@/hooks/useUndoableDeleteTask';
import { meApi, type Me } from '@/api/social';
import { PLACE_ROUTES } from '@/lib/placeRoutes';
import {
  calendarOf,
  clockOf,
  dateChipLabel,
  placeOnScreen,
  quickAddProjects,
  readSpokenDue,
  readSpokenTask,
  type SpokenTask,
} from '@/lib/quickAdd';
import { toSpeakable } from '@/lib/voice/speakable';
import { useSheetStore } from '@/stores/sheetStore';
import { useTranscriptSheetStore } from '@/stores/transcriptSheetStore';
import type { FastHandoff } from '@/lib/fastHandoff';
import { commandReminderChange } from '@/lib/commandReminder';
import { requestTaskSearch } from '@/lib/taskSearchRequest';

/** The screen name each destination publishes (see useCommandScreen), to know when it has arrived. */
const SCREEN_OF: Partial<Record<CommandDestination, string>> = {
  search: 'search',
  today: 'today',
  inbox: 'project',
  projects: 'projects',
  milestones: 'milestones',
};

export type ActStatus = 'idle' | 'thinking' | 'done' | 'error';
export type ActState = {
  status: ActStatus;
  /** The clause being worked on, shown while thinking. */
  heard?: string;
  reply?: string;
  /** The last step, for what the overlay draws under the reply (a list, choices, Ask Lucid). */
  step?: CommandStep;
  canUndo: boolean;
  handoff?: FastHandoff;
};

type Outcome = { reply?: string; undo?: () => Promise<unknown>; touched?: string[]; arrive?: string; stop?: boolean };
/** Where a step came from: the words it was read from, and who read them. */
type Heard = { heard: string; readBy: 'phone' | 'jev' };

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone;
/** After "add a new task" asks what the task should say, how long the next words count as the answer. */
const TITLE_WINDOW_MS = 120_000;
/** What Fast AI asks when an edit leaves out its detail, and the step recorded for the review. */
const QUESTIONS: Record<TaskEditQuestion, { ask: string; did: CommandExecutableStep['kind'] }> = {
  due: { ask: 'When is it due?', did: 'reschedule' },
  comment: { ask: 'What should the comment say?', did: 'comment' },
  subtask: { ask: 'What should the subtask say?', did: 'add_subtasks' },
  title: { ask: 'What should it be called?', did: 'rename' },
  description: { ask: 'What should the description say?', did: 'describe' },
  newDescription: { ask: 'What should the description say?', did: 'describe' },
  reminder: { ask: 'When should I remind you?', did: 'remind' },
};
/** A reply short enough to hear out: cut at a word near 600 characters. */
function clip(text: string, max = 600): string {
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(' '), max - 40))}…`;
}
/**
 * When a spoken reminder is for. A day with no time ("tomorrow", "tonight") gets the hour its
 * words suggest, 9 AM otherwise.
 */
function reminderTime(words: string): Date | null {
  const due = readSpokenDue(words);
  if (!due) return null;
  const at = new Date(due.dueDate);
  if (!due.hasTime) {
    const hour = /\b(?:to)?night\b/i.test(words) ? 20 : /\bevening\b/i.test(words) ? 18 : /\bafternoon\b/i.test(words) ? 14 : 9;
    at.setHours(hour, 0, 0, 0);
  }
  return at;
}
/** How long a task Fast AI acted on still counts as "it" when nothing is open. */
const RECENT_MS = 10 * 60_000;
/** How long a delete is held back so Undo can bring the task back. As long as the pill stays up. */
const DELETE_UNDO_MS = 120_000;

type NewTaskStep = Extract<CommandExecutableStep, { kind: 'create_task' }>;
function newTaskStep(task: SpokenTask): NewTaskStep {
  return {
    kind: 'create_task',
    title: task.title,
    projectId: task.projectId,
    projectName: task.projectName,
    dueDate: task.dueDate?.toISOString() ?? null,
    dueDatePrecision: task.dueDate ? (task.hasTime ? 'time' : 'date') : null,
    dueTimeZone: task.dueDate ? timeZone() : null,
    dueLabel: task.dueLabel,
    milestoneId: task.milestoneId ?? null,
  };
}
/** Worded as the API words it. */
const addedReply = (step: NewTaskStep) =>
  `Added “${step.title}”${step.projectName ? ` to ${step.projectName}` : ''}${step.dueLabel ? `, due ${step.dueLabel}` : ''}.`;

/**
 * Interpreting takes a second or more, long enough to straddle a Clerk token refresh, and the
 * request guard then discards the answer as belonging to an old session. Interpreting changes
 * nothing on the server, so sending it once more is safe.
 */
async function interpret(request: Parameters<typeof commandsApi.run>[0]): Promise<CommandResponse> {
  try {
    return await commandsApi.run(request);
  } catch (error) {
    if (error instanceof AuthSessionChangedError) return commandsApi.run(request);
    // First use without an answer on record: ask here, and carry on if they allow it.
    if (error instanceof ApiError && error.code === AI_CONSENT_REQUIRED && (await askAiConsent()))
      return commandsApi.run(request);
    throw error;
  }
}
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

/**
 * Runs Act instructions: send one instruction, carry out the step that comes back with the same
 * mutations the app's own buttons use, and work through any remaining clauses one at a time,
 * each against whatever the previous step left on screen.
 *
 * Everything done for one instruction can be undone together, newest first.
 */
export function useActCommands({ onOpenTask }: { onOpenTask: (task: Task) => void }) {
  const router = useRouter();
  const pathname = usePathname();
  const pathRef = React.useRef(pathname);
  React.useEffect(() => {
    pathRef.current = pathname;
  }, [pathname]);
  const queryClient = useQueryClient();
  const createTask = useCreateTask();
  const updateTask = useUpdateTask();
  const toggleTask = useToggleTask();
  const deleteTask = useDeleteTask();
  const createProject = useCreateProject();
  const { deleteTask: deleteLater } = useUndoableDeleteTask();
  const deleteProject = useDeleteProject();
  const updateProject = useUpdateProject();
  const createComment = useCreateComment();
  const deleteComment = useDeleteComment();

  const [state, setState] = React.useState<ActState>({ status: 'idle', canUndo: false });
  const runId = React.useRef(0);
  const request = React.useRef({ original: '', startedAt: 0, completed: [] as FastHandoff['completed'] });
  const undos = React.useRef<(() => Promise<unknown>)[]>([]);
  /** Tasks the latest steps acted on, newest first: what "it" and "that" mean, for a while. */
  const recent = React.useRef<{ id: string; at: number }[]>([]);
  const touch = React.useCallback((ids: string[]) => {
    const at = Date.now();
    recent.current = [...ids.map((id) => ({ id, at })), ...recent.current.filter((r) => !ids.includes(r.id))].slice(0, 10);
  }, []);
  // A task from hours ago is not what "the first one" means now: on 2026-09-26 one opened at 03:15
  // was offered for "Open the first one" said on the Journal screen at 06:07.
  const recentIds = React.useCallback(
    () => recent.current.filter((r) => Date.now() - r.at < RECENT_MS).map((r) => r.id),
    []
  );
  /** The screen an instruction was said on, kept before its step moves somewhere else. */
  const saidOn = React.useRef<string | undefined>(undefined);
  /** The recorded instructions of the latest run, so Undo, a choice or Chat can say what came next. */
  const events = React.useRef<string[]>([]);
  /** How the clause being run was read, when a name in it was misheard: for the review. */
  const readAs = React.useRef<string | null>(null);
  /**
   * How the clause being run is being read, stamped on every row it records: the sentence it came
   * from, its place in it, the question it answers, the rule that read it, what was open, and what
   * Jev said. The review reads these instead of piecing them together from rows in time order.
   */
  const clause = React.useRef<Pick<CommandEvent, 'turnId' | 'step' | 'replyTo' | 'rule' | 'context' | 'jev'>>({});
  /** The last row that asked something ("Which task?", "What should the comment say?"). */
  const lastQuestion = React.useRef<string | null>(null);
  /** Records one instruction for the Fast AI review. Returns its id for what happens next. */
  const note = React.useCallback(
    (heard: string, handledBy: 'phone' | 'jev', outcome: CommandEvent['outcome'], extra: Partial<CommandEvent> = {}) => {
      const id = uuidv7();
      events.current = [...events.current, id];
      const screen = saidOn.current;
      const detail = [readAs.current, extra.detail].filter(Boolean).join(' | ');
      const event: CommandEvent = {
        id, mode: 'fast', heard: heard.slice(0, 500), handledBy, outcome, ...(screen ? { screen } : {}),
        ...clause.current, ...extra,
        ...(detail ? { detail: detail.slice(0, 2000) } : {}),
      };
      if (outcome === 'asked' || outcome === 'clarify') lastQuestion.current = id;
      if (__DEV__) console.log('[act:event]', JSON.stringify(event));
      commandEventsApi.record(event);
      return id;
    },
    []
  );
  /** Marks the latest run's instructions as undone, handed to Chat, or answered by a choice. */
  const noteNext = React.useCallback((outcome: CommandEvent['outcome'], detail?: string) => {
    for (const id of events.current) commandEventsApi.update(id, { outcome, ...(detail ? { detail: detail.slice(0, 2000) } : {}) });
  }, []);

  /** The words behind the latest step, recorded on any task it creates. */
  const lastHeard = React.useRef<Heard | undefined>(undefined);
  /** Clauses still to run after a choice the person has to make. */
  const pending = React.useRef<string[]>([]);

  /**
   * The projects and milestones the app already has, for instructions the phone carries out itself
   * ("open Lucidity"). Read from the cache, never fetched on the way: waiting is what this avoids.
   */
  const localContext = React.useCallback(
    (): LocalCommandContext => ({
      projects: (queryClient.getQueryData<Project[]>(['projects']) ?? [])
        .filter((p) => !p.isArchived && p.key !== 'PROC')
        .map((p) => ({ id: p.id, name: p.name })),
      milestones: (queryClient.getQueryData<Milestone[]>(['milestones']) ?? []).map((m) => ({ id: m.id, name: m.name })),
      organizations: (queryClient.getQueryData<Organization[]>(['organizations']) ?? []).map((o) => ({ id: o.id, name: o.name })),
      onScreen: useCommandScreenStore.getState().shown,
    }),
    [queryClient]
  );
  /**
   * Standups and procurement belong to an organization: the one named, else the one on screen,
   * else the one selected on the Team tab, else the only one. With several and nothing to go on,
   * ask which.
   */
  const inOrganization = React.useCallback(
    (response: Pick<CommandResponse, 'step' | 'reply' | 'rest'>): Pick<CommandResponse, 'step' | 'reply' | 'rest'> => {
      const step = response.step;
      if (step.kind !== 'navigate') return response;
      const organizations = localContext().organizations ?? [];
      const placed = organizationFor(step, {
        onScreen: useCommandOrganizationStore.getState().organizationId,
        selected: useTeamsStore.getState().organizationId,
        organizations,
      });
      if (!placed) return response;
      const place = COMMAND_DESTINATIONS.find((d) => d.key === step.destination)?.label ?? step.destination;
      if ('step' in placed) return { ...response, step: placed.step, reply: `Opening ${placed.organization.name} ${place.toLowerCase()}.` };
      if (!placed.choose.length) return { ...response, step: { kind: 'unclear' }, reply: 'You aren’t in an organization yet.' };
      return {
        ...response,
        reply: 'Which organization?',
        step: {
          kind: 'clarify',
          question: 'Which organization?',
          options: placed.choose.slice(0, 4).map((o) => ({ label: `${o.name} ${place.toLowerCase()}`, step: { ...step, organizationId: o.id } })),
        },
      };
    },
    [localContext]
  );
  /** Where a new task may be filed, as the composer offers it. */
  const taskProjects = React.useCallback(
    () => quickAddProjects(queryClient.getQueryData<Project[]>(['projects'])),
    [queryClient]
  );
  /** The project (and milestone) on screen, where a task said here goes. */
  const screenPlace = React.useCallback(() => {
    const screen = useCommandScreenStore.getState().screen;
    if (!screen?.projectId) return null;
    const project = localContext().projects.find((p) => p.id === screen.projectId);
    return {
      projectId: screen.projectId,
      projectName: project?.name ?? (screen.name === 'project' ? (screen.title ?? null) : null),
      milestoneId: screen.milestoneId ?? null,
    };
  }, [localContext]);
  /**
   * A change to one task, said without naming it ("make it due Friday", "move it to Lucidity",
   * "add a comment saying ..."), as the step that carries it out on the phone. `ask` when a detail
   * is missing ("add a comment"): the next words are the answer. Null when it can't be done here.
   */
  const stepForEdit = React.useCallback(
    (
      edit: TaskEdit,
      given: Task
    ): { step: CommandExecutableStep; reply?: string } | { ask: TaskEditQuestion } | { fail: string } | null => {
      // The sheet keeps the task as it was opened; Fast AI's own changes land in the cache.
      const task = findTask(queryClient, given.id) ?? given;
      const ref = { id: task.id, title: task.title };
      switch (edit.kind) {
        case 'due': {
          if (!edit.words) return { ask: 'due' };
          const due = readSpokenDue(edit.words);
          if (!due) return null;
          return {
            step: {
              kind: 'reschedule',
              task: ref,
              dueDate: due.dueDate.toISOString(),
              dueDatePrecision: due.hasTime ? 'time' : 'date',
              dueTimeZone: timeZone(),
              dueLabel: due.dueLabel,
            },
          };
        }
        case 'clearDue':
          return { step: { kind: 'reschedule', task: ref, dueDate: null, dueDatePrecision: null, dueTimeZone: null, dueLabel: null } };
        case 'move':
          return { step: { kind: 'move', task: ref, projectId: edit.projectId, projectName: edit.projectName } };
        case 'status':
          if (edit.status === 'blocked' || edit.status === 'deferred' || edit.status === 'pending')
            return { step: { kind: 'set_status', task: ref, status: edit.status } };
          return { step: { kind: edit.status, task: ref } };
        case 'priority':
          return { step: { kind: 'priority', task: ref, priority: edit.priority } };
        case 'delete':
          return { step: { kind: 'delete', task: ref } };
        case 'close':
          return { step: { kind: 'back' }, reply: `Closed “${task.title}”.` };
        case 'comment':
          return edit.text ? { step: { kind: 'comment', task: ref, text: edit.text } } : { ask: 'comment' };
        case 'subtasks':
          return edit.titles.length ? { step: { kind: 'add_subtasks', task: ref, titles: edit.titles } } : { ask: 'subtask' };
        case 'rename':
          return edit.title ? { step: { kind: 'rename', task: ref, title: edit.title } } : { ask: 'title' };
        case 'describe': {
          if (!edit.text) return { ask: edit.mode === 'set' ? 'newDescription' : 'description' };
          const append = edit.mode === 'append' || (edit.mode === 'add' && !!task.description?.trim());
          return { step: { kind: 'describe', task: ref, description: edit.text, append } };
        }
        case 'clearDescription':
          return { step: { kind: 'describe', task: ref, description: null, append: false } };
        case 'repeat':
          if (edit.frequency && !task.dueDate) return { fail: `Give “${task.title}” a due date first, then it can repeat.` };
          return { step: { kind: 'repeat', task: ref, frequency: edit.frequency } };
        case 'remind': {
          if (!edit.words) return { ask: 'reminder' };
          const relative = readRelativeReminder(edit.words);
          if (relative) {
            if ('error' in relative) return { fail: relative.error };
            if (!task.recurringFrequency || !task.dueDate) return { fail: `Give “${task.title}” a due date and make it repeat first.` };
            return { step: { kind: 'remind_recurring', task: ref, rule: relative.rule } };
          }
          const at = reminderTime(edit.words);
          if (!at) return { fail: 'I couldn’t tell when to remind you.' };
          if (at.getTime() <= Date.now()) return { fail: 'That time has already passed.' };
          const label = dateChipLabel(calendarOf(at), clockOf(at)).replace(/^(Today|Tomorrow)/, (w) => w.toLowerCase());
          return { step: { kind: 'remind', task: ref, reminderAt: at.toISOString(), reminderLabel: label } };
        }
        case 'clearReminder':
          return { step: { kind: 'remind', task: ref, reminderAt: null, reminderLabel: null } };
        case 'read':
          return { step: { kind: 'read', task: ref, what: edit.what } };
        case 'milestone': {
          if (edit.name === null) return { step: { kind: 'set_milestone', task: ref, milestoneId: null, milestoneName: null } };
          if (!task.projectId) return { fail: `“${task.title}” is in the Inbox; move it to a project before giving it a milestone.` };
          const inProject = [
            ...(queryClient.getQueryData<Milestone[]>(['milestones', task.projectId]) ?? []),
            ...(queryClient.getQueryData<Milestone[]>(['milestones']) ?? []),
          ].filter((m, i, all) => m.projectId === task.projectId && all.findIndex((o) => o.id === m.id) === i);
          const milestone = namedTarget(inProject, edit.name);
          if (!milestone) return { fail: `Its project has no milestone called “${edit.name}”.` };
          return { step: { kind: 'set_milestone', task: ref, milestoneId: milestone.id, milestoneName: milestone.name } };
        }
      }
    },
    [queryClient]
  );
  /** Set when a question was asked about a task ("When is it due?"); the next words answer it. */
  const awaiting = React.useRef<{ task: Task; question: TaskEditQuestion; until: number } | null>(null);
  /** Set when "delete a project" asked which; the next words are its name. */
  const projectAsked = React.useRef<{ verb: 'delete' | 'archive'; until: number } | null>(null);
  /**
   * What a change to a whole project becomes. Deleting one deletes all its tasks with no undo, so
   * it is offered as a choice, with archiving (which can be undone) beside it, as the project
   * sheet asks before its own delete.
   */
  const planProjectChange = React.useCallback(
    async (change: ProjectEdit): Promise<
      | { ask: 'delete' | 'archive' }
      | { problem: string }
      | { confirm: Extract<CommandStep, { kind: 'clarify' }>; reply: string }
      | { step: CommandExecutableStep; reply: string }
    > => {
      if (!change.project) {
        if (change.name) return { problem: `There’s no project called “${change.name}”.` };
        if (change.kind === 'renameProject') return { problem: 'Say which project to rename, or open it first.' };
        return { ask: change.kind === 'deleteProject' ? 'delete' : 'archive' };
      }
      const project = { id: change.project.id, title: change.project.name };
      if (change.kind === 'renameProject') {
        const step: CommandExecutableStep = { kind: 'rename_project', project, name: change.to };
        return { step, reply: describe(step) };
      }
      const archive: CommandExecutableStep = { kind: 'archive_project', project };
      if (change.kind === 'archiveProject') return { step: archive, reply: describe(archive) };
      const counts = await queryClient
        .fetchQuery({ queryKey: ['taskCounts', 'byProject'], queryFn: projectTaskCounts, staleTime: 30_000 })
        .catch(() => null);
      const total = counts?.get(project.id)?.total;
      const tasks = total === undefined ? 'all of its tasks' : total === 1 ? 'its one task' : `all ${total} of its tasks`;
      const question = total === 0 ? `Delete “${project.title}”? It has no tasks.` : `Delete “${project.title}” and ${tasks}? That can’t be undone.`;
      return {
        reply: question,
        confirm: {
          kind: 'clarify',
          question,
          options: [
            { label: `Delete “${project.title}”`, step: { kind: 'delete_project', project } },
            { label: 'Archive it instead', step: archive },
          ],
        },
      };
    },
    [queryClient]
  );


  /** Set when "add a new task" asked what the task should say; the next words are the answer. */
  const titleUntil = React.useRef(0);
  /**
   * "add ..." carried out on the phone, reading the words as the composer reads typed ones. Null
   * when the instruction isn't certainly an add; `ask` when it names no task ("add a new task").
   */
  const addLocally = React.useCallback(
    (text: string, single: boolean, isTitle: boolean) => {
      const clauses = single || isTitle ? [] : proposeClauses(text);
      // "add pick up kids and take them to school" is one task. Split only when everything after
      // the add is also certain here ("... and add eggs", "... and go to projects"); otherwise the
      // whole instruction goes to Jev, which decides whether it is one step or several.
      const certain = (c: string) => addedTaskWords(c) !== null || planLocally(c, localContext(), true) !== null;
      if (clauses.length > 1 && !clauses.slice(1).every(certain)) return null;
      const first = clauses[0] ?? text;
      const rest = clauses.slice(1);
      const words = isTitle ? normalizeInstruction(first) : addedTaskWords(first);
      if (words === null) return null;
      if (!words) return { ask: true as const, rest };
      const step = newTaskStep(placeOnScreen(readSpokenTask(words, taskProjects()), first, screenPlace()));
      return { ask: false as const, step, reply: addedReply(step), rest };
    },
    [taskProjects, localContext, screenPlace]
  );
  /**
   * A task Jev chose to create, read once more the way the composer would: Jev's date options
   * missed spoken times, so "go for a movie on monday six pm" was saved with no date and the
   * words left in its title. Only fills what Jev left empty.
   */
  const completeNewTask = React.useCallback(
    (step: NewTaskStep, heard: string): NewTaskStep => {
      if (step.dueDate && step.projectId) return step;
      const read = readSpokenTask(step.title, taskProjects());
      const date = !step.dueDate && read.dueDate;
      const place = !step.projectId && read.projectId;
      const task: SpokenTask = {
        title: date || place ? read.title : step.title,
        dueDate: date ? read.dueDate : step.dueDate ? new Date(step.dueDate) : null,
        hasTime: date ? read.hasTime : step.dueDatePrecision === 'time',
        dueLabel: date ? read.dueLabel : step.dueLabel,
        projectId: place ? read.projectId : step.projectId,
        projectName: place ? read.projectName : step.projectName,
      };
      // Jev files a task with no named project in the Inbox; said on a project's page it goes there.
      const placed = placeOnScreen(task, heard, screenPlace());
      return date || place || placed !== task ? newTaskStep(placed) : step;
    },
    [taskProjects, screenPlace]
  );

  /** Load that cache while someone is still speaking, so it is there when the words arrive. */
  const warm = React.useCallback(() => {
    void queryClient.prefetchQuery({ queryKey: ['projects'], queryFn: projectsApi.list, staleTime: 60_000 });
    void queryClient.prefetchQuery({ queryKey: ['milestones'], queryFn: () => milestonesApi.list(), staleTime: 60_000 });
  }, [queryClient]);

  const loadTask = React.useCallback(
    async (id: string) => findTask(queryClient, id) ?? (await tasksApi.get(id)),
    [queryClient]
  );
  /**
   * Tasks Fast AI acted on lately, newest first, for "Which task?" when an edit that needs one
   * is said with no task open. Fetched when no list holds them: the Dashboard loads none.
   */
  const recentTasks = React.useCallback(
    async () => (await Promise.all(recentIds().slice(0, 3).map((id) => loadTask(id).catch(() => null))))
      .filter((t): t is Task => !!t),
    [loadTask, recentIds]
  );
  /** A task's description, its latest comments, or both with its title, as a reply to be spoken. */
  const readOut = React.useCallback(
    async (task: Task, what: 'description' | 'comments' | 'all'): Promise<string> => {
      if (what === 'comments') {
        const comments = queryClient.getQueryData<Comment[]>(['comments', task.id]) ?? (await commentsApi.list(task.id));
        if (!comments.length) return `No comments on “${task.title}”.`;
        const latest = comments.slice(-3).map((c) => `${c.authorName ? `${c.authorName}: ` : ''}${toSpeakable(c.content)}`);
        const count = comments.length === 1 ? 'One comment' : `${comments.length} comments`;
        return clip(`${count}${comments.length > 3 ? ', the latest three' : ''}. ${latest.join(' ')}`);
      }
      const description = task.description?.trim() ? toSpeakable(task.description) : null;
      if (what === 'description') return description ? clip(description) : `“${task.title}” has no description.`;
      const due = task.dueDate
        ? `, due ${dateChipLabel(calendarOf(new Date(task.dueDate)), task.dueDatePrecision === 'time' ? clockOf(new Date(task.dueDate)) : null)}`
        : '';
      return clip(`“${task.title}”${due}. ${description ?? 'No description.'}`);
    },
    [queryClient]
  );

  const execute = React.useCallback(
    async (step: CommandExecutableStep, heard?: Heard): Promise<Outcome> => {
      // The task sheet covers every screen, so going somewhere behind it looks like nothing happened.
      const leaveSheet = () => {
        if (useSheetStore.getState().isPresented) useSheetStore.getState().closeSheet();
      };
      switch (step.kind) {
        case 'navigate':
          leaveSheet();
          if (step.destination === 'standups' || step.destination === 'procurement') {
            // Always given an organization by the time it gets here; see `inOrganization`.
            if (step.organizationId) router.push(`/${step.destination}/${step.organizationId}` as Href);
            return {};
          }
          if (step.destination === 'profile') {
            const me = queryClient.getQueryData<Me>(['me']) ?? (await meApi.get());
            if (!me.handle) throw new Error('Pick a handle in Settings first, and your profile will be there.');
            router.navigate(`/profile/${me.handle}` as Href);
            return {};
          }
          if (step.destination === 'ask_lucid') {
            useTranscriptSheetStore.getState().show();
            return {};
          }
          router.navigate(PLACE_ROUTES[step.destination] as Href);
          return { arrive: SCREEN_OF[step.destination] };
        case 'back': {
          // Out of the task sheet first, a level at a time, then back a screen.
          const sheet = useSheetStore.getState();
          if (sheet.isPresented) {
            if (sheet.canGoBack()) sheet.goBack();
            else sheet.closeSheet();
          } else if (router.canGoBack()) router.back();
          return {};
        }
        case 'search_tasks':
          leaveSheet();
          requestTaskSearch(step.query);
          router.navigate(PLACE_ROUTES.search as Href);
          // Nothing is picked, so a following "mark it done" must not land on some other task.
          return { stop: true };
        case 'open': {
          if (step.item.kind === 'task') {
            onOpenTask(await loadTask(step.item.id));
            return { touched: [step.item.id], stop: true };
          }
          leaveSheet();
          router.push((step.item.kind === 'project' ? `/project/${step.item.id}` : `/milestone/${step.item.id}`) as Href);
          return { arrive: step.item.kind };
        }
        case 'create_task': {
          // Jev read it, or the phone found neither a date nor a project: let smart capture look
          // again in the background. A field left out rather than sent as null stays open for it
          // to suggest; a null would lock it as a deliberate "Inbox" or "no date".
          const unsure = heard?.readBy === 'jev' || (!step.dueDate && !step.projectId);
          const created = await createTask.mutateAsync({
            title: step.title,
            ...(step.projectId || !unsure ? { projectId: step.projectId } : {}),
            ...(step.milestoneId ? { milestoneId: step.milestoneId } : {}),
            ...(step.dueDate ? { dueDate: new Date(step.dueDate) } : unsure ? {} : { dueDate: null }),
            captureContext: {
              capturedAt: new Date().toISOString(),
              timeZone: timeZone(),
              source: 'app',
              analyze: unsure,
              ...(heard ? { heard: heard.heard.slice(0, 500), readBy: heard.readBy } : {}),
            },
          } as Parameters<typeof createTask.mutateAsync>[0]);
          return { touched: [created.id], undo: () => deleteTask.mutateAsync(created.id) };
        }
        case 'create_project': {
          const project = await createProject.mutateAsync({ name: step.name } as Parameters<typeof createProject.mutateAsync>[0]);
          return { undo: () => deleteProject.mutateAsync(project.id) };
        }
        case 'complete':
        case 'reopen': {
          const task = await loadTask(step.task.id);
          const done = task.status === 'completed';
          if (step.kind === 'complete' && done) return { reply: `“${task.title}” is already done.`, touched: [task.id] };
          if (step.kind === 'reopen' && !done) return { reply: `“${task.title}” isn’t done yet.`, touched: [task.id] };
          await toggleTask.mutateAsync(task.id);
          // Undo targets the occurrence captured before completion, never the new current year.
          const undo = task.recurringFrequency && !done
            ? async () => {
                if (!task.currentOccurrenceId) throw new Error('The completed occurrence is unavailable.');
                await tasksApi.updateOccurrence(task.id, task.currentOccurrenceId, { state: 'pending' });
                await invalidateTasks(queryClient);
              }
            : () => toggleTask.mutateAsync(task.id);
          return { touched: [task.id], undo };
        }
        case 'start': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { status: 'in_progress' } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { status: task.status } }) };
        }
        case 'delete': {
          const task = await loadTask(step.task.id);
          // Gone from every list now, deleted on the server once the Undo window has passed.
          const restore = deleteLater(task.id, { delayMs: DELETE_UNDO_MS, toast: false });
          return { undo: async () => restore() };
        }
        case 'reschedule': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { dueDate: step.dueDate ? new Date(step.dueDate) : null } });
          return {
            touched: [task.id],
            undo: () => updateTask.mutateAsync({ id: task.id, data: { dueDate: task.dueDate ? new Date(task.dueDate) : null } }),
          };
        }
        case 'move': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { projectId: step.projectId } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { projectId: task.projectId ?? null } }) };
        }
        case 'comment': {
          const comment = await createComment.mutateAsync({ taskId: step.task.id, content: step.text });
          return {
            touched: [step.task.id],
            undo: () => deleteComment.mutateAsync({ taskId: step.task.id, commentId: comment.id }),
          };
        }
        case 'add_subtasks': {
          // Filed as the sheet's Add Subtask files one, with the words heard kept for the review.
          const parent = await loadTask(step.task.id);
          const made: Task[] = [];
          for (const title of step.titles) {
            made.push(await createTask.mutateAsync({
              title,
              projectId: parent.projectId,
              parentTaskId: parent.id,
              status: 'pending',
              priority: 500,
              captureContext: {
                capturedAt: new Date().toISOString(),
                timeZone: timeZone(),
                source: 'app',
                analyze: false,
                ...(heard ? { heard: heard.heard.slice(0, 500), readBy: heard.readBy } : {}),
              },
            } as Parameters<typeof createTask.mutateAsync>[0]));
          }
          return { touched: [parent.id], undo: () => Promise.all(made.map((t) => deleteTask.mutateAsync(t.id))) };
        }
        case 'rename': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { title: step.title } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { title: task.title } }) };
        }
        case 'set_status': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { status: step.status } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { status: task.status } }) };
        }
        case 'priority': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { priority: step.priority } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { priority: task.priority } }) };
        }
        case 'delete_project': {
          await deleteProject.mutateAsync(step.project.id);
          if (pathRef.current.includes(step.project.id) && router.canGoBack()) router.back();
          return {};
        }
        case 'archive_project': {
          await updateProject.mutateAsync({ id: step.project.id, data: { isArchived: true } });
          return { undo: () => updateProject.mutateAsync({ id: step.project.id, data: { isArchived: false } }) };
        }
        case 'rename_project': {
          const before = queryClient.getQueryData<Project[]>(['projects'])?.find((p) => p.id === step.project.id)?.name ?? step.project.title;
          await updateProject.mutateAsync({ id: step.project.id, data: { name: step.name } });
          return { undo: () => updateProject.mutateAsync({ id: step.project.id, data: { name: before } }) };
        }
        case 'read': {
          const task = await loadTask(step.task.id);
          return { touched: [task.id], reply: await readOut(task, step.what) };
        }
        case 'repeat': {
          const task = await loadTask(step.task.id);
          // Checked again here for a step Jev read, which never passed through stepForEdit.
          if (step.frequency && !task.dueDate) throw new Error(`Give “${task.title}” a due date first, then it can repeat.`);
          await updateTask.mutateAsync({ id: task.id, data: {
            recurringFrequency: step.frequency,
            ...(step.frequency && !task.recurringFrequency ? { recurrenceTimeZone: timeZone() } : {}),
          } });
          return {
            touched: [task.id],
            undo: () => updateTask.mutateAsync({ id: task.id, data: { recurringFrequency: task.recurringFrequency ?? null, recurrenceTimeZone: task.recurrenceTimeZone } }),
          };
        }
        case 'remind':
        case 'remind_recurring': {
          const task = await loadTask(step.task.id);
          const change = commandReminderChange(task, step, timeZone());
          await updateTask.mutateAsync({ id: task.id, data: change.data });
          return {
            touched: [task.id],
            reply: change.reply,
            undo: () => updateTask.mutateAsync({ id: task.id, data: change.undo }),
          };
        }
        case 'set_milestone': {
          const task = await loadTask(step.task.id);
          await updateTask.mutateAsync({ id: task.id, data: { milestoneId: step.milestoneId } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { milestoneId: task.milestoneId ?? null } }) };
        }
        case 'describe': {
          const task = await loadTask(step.task.id);
          const before = task.description?.trim() ? task.description : null;
          const description = step.description && step.append && before ? `${before.trimEnd()}\n\n${step.description}` : step.description;
          await updateTask.mutateAsync({ id: task.id, data: { description } });
          return { touched: [task.id], undo: () => updateTask.mutateAsync({ id: task.id, data: { description: before } }) };
        }
        case 'list':
          return { touched: step.tasks.slice(0, 3).map((t) => t.id) };
      }
    },
    [router, queryClient, onOpenTask, loadTask, readOut, updateProject, createTask, deleteTask, deleteLater, createProject, deleteProject, toggleTask, updateTask, createComment, deleteComment]
  );

  /** A step that changes the screen is only done once the new screen has published its rows. */
  const arrive = React.useCallback(async (name: string | undefined, from: string) => {
    const deadline = Date.now() + 2500;
    while (Date.now() < deadline) {
      await wait(120);
      const screen = useCommandScreenStore.getState().screen;
      if (name ? screen?.name === name && screen.items.length > 0 : pathRef.current !== from) break;
    }
    if (name) await wait(150); // let a list that is still filling in settle
  }, []);

  const loop = React.useCallback(
    async (id: number, first: string, rest: string[], single: boolean, reply?: string, last?: CommandStep) => {
      let queue = [first, ...rest];
      let isSingle = single;
      let lastReply = reply;
      let lastStep = last;
      while (queue.length) {
        const heard = queue.shift()!;
        // Your own names put back where recognition misheard them ("nucleus of" is Neucleosoft).
        // Everything reads the repaired words; the record keeps what was heard.
        const context = localContext();
        // A search is for the words as heard: "SSD" must not become a name that sounds like it.
        const literal = [heard, ...proposeClauses(heard)].some((c) => taskSearchWords(c) !== null);
        const { text, repaired } = repairNames(
          heard,
          literal ? [] : [...context.projects, ...context.milestones, ...(context.organizations ?? [])].map((t) => t.name)
        );
        readAs.current = repaired.length ? `read as: ${text}` : null;
        setState((s) => ({ ...s, status: 'thinking', heard: text }));
        const started = Date.now();
        saidOn.current = useCommandScreenStore.getState().screen?.name ?? (pathRef.current.slice(0, 40) || undefined);
        const isTitle = Date.now() < titleUntil.current;
        titleUntil.current = 0;
        // The task open in its sheet, if any: what "it" and "this" mean.
        const sheet = useSheetStore.getState();
        const open = sheet.isPresented ? sheet.currentTask() : null;
        const answering = awaiting.current && Date.now() < awaiting.current.until ? awaiting.current : null;
        awaiting.current = null;
        // A whole project first: "rename this project to ..." would otherwise rename the open task.
        const namingProject = projectAsked.current && Date.now() < projectAsked.current.until ? projectAsked.current.verb : null;
        projectAsked.current = null;
        const screen = useCommandScreenStore.getState().screen;
        const onScreenProject = screen?.projectId;
        clause.current = {
          turnId: clause.current.turnId ?? uuidv7(),
          step: (clause.current.step ?? -1) + 1,
          ...(answering || isTitle || namingProject ? { replyTo: lastQuestion.current ?? undefined } : {}),
          context: contextOf(open, screen),
        };
        const projectChange = answering || isTitle ? null : projectEdit(
          namingProject ? `${namingProject} the project ${text}` : text,
          context.projects,
          context.projects.find((p) => p.id === onScreenProject) ?? null
        );
        if (projectChange) clause.current.rule = `projectEdit:${projectChange.kind}`;
        const planned = projectChange ? await planProjectChange(projectChange) : null;
        if (id !== runId.current) return;
        if (planned && ('ask' in planned || 'problem' in planned)) {
          const reply = 'ask' in planned ? 'Which project?' : planned.problem;
          note(heard, 'phone', 'ask' in planned ? 'asked' : 'unclear', { did: projectChange!.kind, reply, ms: Date.now() - started });
          if ('ask' in planned) projectAsked.current = { verb: planned.ask, until: Date.now() + TITLE_WINDOW_MS };
          pending.current = queue;
          setState({ status: 'done', reply, step: 'problem' in planned ? { kind: 'unclear' } : undefined, canUndo: undos.current.length > 0 });
          return;
        }
        if (planned && 'confirm' in planned) {
          note(heard, 'phone', 'clarify', {
            did: projectChange!.kind, reply: planned.reply, ms: Date.now() - started,
            detail: planned.confirm.options.map((o) => o.label).join(' | '),
          });
          pending.current = queue;
          setState({ status: 'done', reply: planned.reply, step: planned.confirm, canUndo: undos.current.length > 0 });
          return;
        }
        const projectStep = planned;
        const edit = answering ? answerTo(answering.question, text) : isTitle || projectChange ? null : taskEdit(text, taskProjects(), context.milestones);
        if (edit) clause.current.rule = answering ? `answer:${answering.question}` : `taskEdit:${edit.kind}`;
        // "Read the description of the first task" with no task open: the first task on screen.
        const counted = !open && edit?.kind === 'read' && edit.position
          ? pickByOrdinal(context.onScreen ?? [], { position: edit.position, kind: 'task' })
          : null;
        const target = answering?.task ?? open ?? (counted ? (findTask(queryClient, counted.id) ?? null) : null);
        const edited = edit && target ? stepForEdit(edit, target) : null;
        // An edit only the phone can make, with no task open to make it to. Jev would read "close the
        // task" as completing one, and "add a comment ..." as a new task, so offer the tasks just
        // acted on instead.
        if (edit && !target && phoneOnlyEdit(edit)) {
          const options = edit.kind === 'close' ? [] : (await recentTasks()).flatMap((t) => {
            const made = stepForEdit(edit, t);
            return made && 'step' in made ? [{ label: t.title, step: made.step }] : [];
          });
          if (id !== runId.current) return;
          const reply = edit.kind === 'close' ? 'No task is open.' : options.length ? 'Which task?' : 'Open the task first, then say that again.';
          const step: CommandStep | undefined = options.length ? { kind: 'clarify', question: reply, options } : undefined;
          note(heard, 'phone', options.length ? 'clarify' : 'unclear', {
            did: edit.kind, reply, ms: Date.now() - started,
            ...(options.length ? { detail: options.map((o) => o.label).join(' | ').slice(0, 2000) } : {}),
          });
          pending.current = queue;
          setState({ status: 'done', reply, step, canUndo: undos.current.length > 0 });
          return;
        }
        if (edited && 'fail' in edited) {
          note(heard, 'phone', 'unclear', { did: edit!.kind, reply: edited.fail, ms: Date.now() - started });
          pending.current = queue;
          setState({ status: 'done', reply: edited.fail, step: { kind: 'unclear' }, canUndo: undos.current.length > 0 });
          return;
        }
        if (edited && 'ask' in edited) {
          const { ask, did } = QUESTIONS[edited.ask];
          note(heard, 'phone', 'asked', { did, reply: ask, ms: Date.now() - started, target: { kind: 'task', id: target!.id, title: clip200(target!.title) } });
          awaiting.current = { task: target!, question: edited.ask, until: Date.now() + TITLE_WINDOW_MS };
          pending.current = queue;
          setState({ status: 'done', reply: ask, canUndo: undos.current.length > 0 });
          return;
        }
        const local = edited || projectStep || isTitle ? null : planLocally(text, localContext(), isSingle);
        const added = edited || projectStep || local ? null : addLocally(text, isSingle, isTitle);
        // "What's overdue" needs the database but no model: read here, with the rows from the API.
        const asked = edited || projectStep || local || added ? null : planListQuestion(text, isSingle);
        if (!edited && !projectStep)
          clause.current.rule = local ? `resolveLocalCommand:${local.step.kind}`
            : added ? (isTitle ? 'answer:title' : 'addedTaskWords')
              : asked ? `listQuestion:${asked.list}` : 'jev';
        if (added?.ask) {
          if (__DEV__) console.log('[act]', JSON.stringify({ heard: text, via: 'phone', did: 'asked for a title' }));
          note(heard, 'phone', 'asked', { did: 'create_task', reply: 'What should the task say?', ms: Date.now() - started });
          titleUntil.current = Date.now() + TITLE_WINDOW_MS;
          pending.current = [...added.rest, ...queue];
          setState({ status: 'done', reply: 'What should the task say?', canUndo: undos.current.length > 0 });
          return;
        }
        let response: Pick<CommandResponse, 'step' | 'reply' | 'rest'>;
        if (edited) response = { step: edited.step, reply: edited.reply ?? describe(edited.step), rest: [] };
        else if (projectStep) response = { step: projectStep.step, reply: projectStep.reply, rest: [] };
        else if (local) response = { step: local.step, reply: describeLocalStep(local.step), rest: local.rest };
        else if (added) response = { step: added.step, reply: added.reply, rest: added.rest };
        else {
          try {
            const answered = await interpret({
              text: asked?.text ?? text,
              ...(asked ? { list: asked.list } : {}),
              capturedAt: new Date().toISOString(),
              timeZone: timeZone(),
              screen: useCommandScreenStore.getState().screen ?? { name: pathRef.current.slice(0, 40) || 'home', items: [] },
              recentTaskIds: open ? [open.id, ...recentIds().filter((id) => id !== open.id)].slice(0, 10) : recentIds(),
              single: asked ? true : isSingle,
            });
            if (answered.trace) clause.current.jev = answered.trace;
            response = asked ? { ...answered, rest: asked.rest } : answered;
          } catch (error) {
            if (id !== runId.current) return;
            const reason = error instanceof Error ? error.message : 'Couldn’t reach Lucid.';
            note(heard, asked ? 'phone' : 'jev', 'failed', { detail: reason, ms: Date.now() - started });
            setState({ status: 'error', reply: reason, canUndo: undos.current.length > 0 });
            return;
          }
        }
        if (id !== runId.current) return;
        isSingle = true;
        queue = [...response.rest, ...queue];
        response = inOrganization(response);
        // "Add a comment ..." is never a new task, whoever read it: Jev once had no other way to read it.
        if (response.step.kind === 'create_task' && !added && isTaskEditPhrase(text))
          response = { step: { kind: 'unclear' }, reply: 'Which task? Open it first, then say that again.', rest: response.rest };
        if (response.step.kind === 'create_task' && !added) {
          const completed = completeNewTask(response.step, text);
          if (completed !== response.step) response = { ...response, step: completed, reply: addedReply(completed) };
        }
        const step = response.step;
        // An API from before list questions ignores `list` and asks Jev, which its trace shows.
        if (asked && clause.current.jev) clause.current.rule = 'jev';
        const handledBy = edited || projectStep || local || added || (asked && !clause.current.jev) ? 'phone' : 'jev';
        // Which instructions the phone handled and which went to Jev, for tuning what stays local.
        if (__DEV__) console.log('[act]', JSON.stringify({ heard: text, via: handledBy, did: step.kind, ms: Date.now() - started }));
        if (step.kind === 'clarify' || step.kind === 'lucid' || step.kind === 'unclear') {
          const eventId = note(heard, handledBy, step.kind, {
            did: step.kind,
            reply: response.reply.slice(0, 500),
            ms: Date.now() - started,
            ...(step.kind === 'clarify' ? { detail: step.options.map((o) => o.label).join(' | ').slice(0, 2000) } : {}),
          });
          pending.current = queue;
          setState({
            status: 'done', reply: response.reply, step, canUndo: undos.current.length > 0,
            handoff: {
              ...request.current, completed: [...request.current.completed], eventId,
              turnId: clause.current.turnId!, remaining: [text, ...queue],
              context: clause.current.context, screen: saidOn.current,
            },
          });
          return;
        }
        const from = pathRef.current;
        lastHeard.current = { heard, readBy: handledBy };
        let outcome: Outcome;
        try {
          outcome = await execute(step, lastHeard.current);
        } catch (error) {
          if (id !== runId.current) return;
          const reason = error instanceof Error ? error.message : 'That didn’t work.';
          note(heard, handledBy, 'failed', { did: step.kind, detail: reason, ms: Date.now() - started, target: targetOf(step) });
          setState({ status: 'error', reply: reason, step, canUndo: undos.current.length > 0 });
          return;
        }
        if (id !== runId.current) return;
        note(heard, handledBy, 'done', {
          did: step.kind, reply: (outcome.reply ?? response.reply).slice(0, 500), ms: Date.now() - started, target: targetOf(step, outcome.touched),
        });
        request.current.completed.push({ reply: outcome.reply ?? response.reply, target: targetOf(step, outcome.touched) });
        if (outcome.undo) undos.current.push(outcome.undo);
        if (outcome.touched?.length) touch(outcome.touched);
        lastReply = outcome.reply ?? response.reply;
        lastStep = step;
        if (outcome.stop) queue = [];
        else if (queue.length && (step.kind === 'navigate' || step.kind === 'open')) {
          // A next clause the phone handles itself ("open Lucidity") doesn't read the screen, so
          // it only waits for the route to change, not for the new screen's rows.
          // Not counting "the first task": that one needs the new screen's rows, so it waits.
          const nextIsLocal = planLocally(queue[0]!, { ...localContext(), onScreen: undefined }, true) !== null;
          await arrive(nextIsLocal ? undefined : outcome.arrive, from);
        }
      }
      pending.current = [];
      setState({ status: 'done', reply: lastReply, step: lastStep, canUndo: undos.current.length > 0 });
    },
    [execute, arrive, localContext, addLocally, completeNewTask, inOrganization, stepForEdit, recentTasks, taskProjects, queryClient, planProjectChange, recentIds, touch, note]
  );

  /** Carry out one of the options offered, then whatever came after it. */
  // A glass chip can deliver one tap twice; running a toggle twice would undo it.
  const busy = React.useRef(false);
  const choose = React.useCallback(
    async (step: CommandExecutableStep) => {
      if (busy.current) return;
      busy.current = true;
      setTimeout(() => (busy.current = false), 400);
      const id = ++runId.current;
      const rest = pending.current;
      pending.current = [];
      setState((s) => ({ ...s, status: 'thinking', heard: undefined }));
      try {
        const from = pathRef.current;
        noteNext('chose', describe(step));
        // A choice Jev offered for the words heard last.
        const outcome = await execute(step, lastHeard.current && { ...lastHeard.current, readBy: 'jev' });
        if (id !== runId.current) return;
        if (outcome.undo) undos.current.push(outcome.undo);
        if (outcome.touched?.length) touch(outcome.touched);
        const reply = outcome.reply ?? describe(step);
        request.current.completed.push({ reply, target: targetOf(step, outcome.touched) });
        if (outcome.stop || !rest.length) {
          setState({ status: 'done', reply, step, canUndo: undos.current.length > 0 });
          return;
        }
        if (step.kind === 'navigate' || step.kind === 'open') await arrive(outcome.arrive, from);
        void loop(id, rest[0]!, rest.slice(1), true, reply, step);
      } catch (error) {
        setState({ status: 'error', reply: error instanceof Error ? error.message : 'That didn’t work.', canUndo: undos.current.length > 0 });
      }
    },
    [execute, arrive, loop, noteNext, touch]
  );

  // "The second one" picks from what was just offered, the way tapping it would.
  const offered = React.useRef<Choice[]>([]);
  const offeredQuestion = React.useRef(false);
  React.useEffect(() => {
    offered.current = state.status === 'done' ? choicesOf(state.step) : [];
    offeredQuestion.current = state.status === 'done' && state.step?.kind === 'clarify';
  }, [state]);

  const run = React.useCallback(
    (text: string) => {
      const ref = offered.current.length ? ordinalReference(text) : null;
      // "yes", "archive it": an answer to a question just asked, not to a list just shown.
      const said = !ref && offeredQuestion.current ? choiceBySaying(offered.current.map((o) => o.label), text) : null;
      const picked = ref ? pickByOrdinal(offered.current, { position: ref.position }) : said !== null ? offered.current[said]! : null;
      if (picked) {
        void choose(picked.step);
        return;
      }
      const id = ++runId.current;
      undos.current = [];
      request.current = { original: text, startedAt: Date.now(), completed: [] };
      pending.current = [];
      events.current = [];
      clause.current = { turnId: uuidv7(), step: -1 };
      void loop(id, text, [], false);
    },
    [loop, choose]
  );

  const undo = React.useCallback(async () => {
    if (busy.current) return;
    busy.current = true;
    setTimeout(() => (busy.current = false), 400);
    const steps = undos.current.splice(0).reverse();
    noteNext('undone');
    runId.current++;
    setState((s) => ({ ...s, status: 'thinking', heard: undefined }));
    try {
      for (const step of steps) await step();
      setState({ status: 'done', reply: 'Undone.', canUndo: false });
    } catch (error) {
      setState({ status: 'error', reply: error instanceof Error ? error.message : 'Couldn’t undo that.', canUndo: false });
    }
  }, [noteNext]);

  const reset = React.useCallback(() => {
    runId.current++;
    pending.current = [];
    setState({ status: 'idle', canUndo: undos.current.length > 0 });
  }, []);

  /** Handing the latest instruction to Chat, for the review. */
  const handedToChat = React.useCallback((eventId?: string) => {
    const id = eventId ?? events.current.at(-1);
    if (id) void commandEventsApi.update(id, { outcome: 'handed_to_chat' });
  }, []);

  return { state, run, choose, undo, reset, warm, handedToChat };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const clip200 = (s: string) => s.slice(0, 200);

/** What was open when an instruction was said: the task in its sheet, and what the screen shows. */
function contextOf(open: Task | null, screen: { projectId?: string; milestoneId?: string; title?: string } | null | undefined): CommandEvent['context'] {
  return {
    ...(open && UUID.test(open.id) ? { sheetTaskId: open.id, sheetTaskTitle: clip200(open.title) } : {}),
    ...(screen?.projectId && UUID.test(screen.projectId) ? { projectId: screen.projectId } : {}),
    ...(screen?.milestoneId && UUID.test(screen.milestoneId) ? { milestoneId: screen.milestoneId } : {}),
    ...(screen?.title ? { screenTitle: clip200(screen.title) } : {}),
  };
}

/** What a step acted on, for the record; a new task gets the id it was saved with. */
function targetOf(step: CommandExecutableStep, touched?: string[]): CommandEvent['target'] {
  if ('task' in step) return { kind: 'task', id: step.task.id, title: clip200(step.task.title) };
  if ('project' in step) return { kind: 'project', id: step.project.id, title: clip200(step.project.title) };
  switch (step.kind) {
    case 'open': return { kind: step.item.kind, id: step.item.id, title: clip200(step.item.title) };
    case 'navigate': return { kind: 'screen', id: step.destination };
    case 'create_task': return { kind: 'task', ...(touched?.[0] ? { id: touched[0] } : {}), title: clip200(step.title) };
    case 'create_project': return { kind: 'project', title: clip200(step.name) };
    case 'list': return { kind: 'list', title: clip200(step.title) };
    case 'search_tasks': return { kind: 'search', title: clip200(step.query) };
    default: return undefined;
  }
}

/** The reply for a step the person picked from a choice, where the API's reply was the question. */
export type Choice = { label: string; step: CommandExecutableStep };

/** What the pill offers after a reply: the options asked about, or the first tasks of a list. */
export function choicesOf(step: CommandStep | undefined): Choice[] {
  if (step?.kind === 'clarify') return step.options;
  if (step?.kind !== 'list') return [];
  return step.tasks.slice(0, 4).map((t) => ({
    label: t.due ? `${t.title} · ${t.due}` : t.title,
    step: { kind: 'open', item: { kind: 'task', id: t.id, title: t.title } },
  }));
}

function describe(step: CommandExecutableStep): string {
  switch (step.kind) {
    case 'navigate': return 'Done.';
    case 'back':
    case 'search_tasks': return describeLocalStep(step);
    case 'open': return `Opening “${step.item.title}”.`;
    case 'create_task': return `Added “${step.title}”.`;
    case 'create_project': return `Created the project “${step.name}”.`;
    case 'complete': return `Completed “${step.task.title}”.`;
    case 'reopen': return `Reopened “${step.task.title}”.`;
    case 'start': return `Started “${step.task.title}”.`;
    case 'delete': return `Deleted “${step.task.title}”.`;
    case 'reschedule': return step.dueLabel ? `“${step.task.title}” is now due ${step.dueLabel}.` : `Cleared the due date on “${step.task.title}”.`;
    case 'move': return `Moved “${step.task.title}” to ${step.projectName ?? 'the Inbox'}.`;
    case 'comment': return `Commented on “${step.task.title}”.`;
    case 'add_subtasks':
      return step.titles.length === 1
        ? `Added the subtask “${step.titles[0]}” to “${step.task.title}”.`
        : `Added ${step.titles.length} subtasks to “${step.task.title}”.`;
    case 'rename': return `Renamed “${step.task.title}” to “${step.title}”.`;
    case 'set_status':
      if (step.status === 'deferred') return `Deferred “${step.task.title}”.`;
      return step.status === 'blocked' ? `Marked “${step.task.title}” blocked.` : `Marked “${step.task.title}” pending.`;
    case 'priority': return `“${step.task.title}” is now ${priorityLabel(step.priority)}.`;
    case 'repeat': return step.frequency ? `“${step.task.title}” repeats ${step.frequency}.` : `“${step.task.title}” no longer repeats.`;
    case 'remind': return step.reminderLabel ? `Reminder for “${step.task.title}”: ${step.reminderLabel}.` : `Removed the reminder on “${step.task.title}”.`;
    case 'remind_recurring': return `Reminder for “${step.task.title}”: ${relativeReminderLabel(step.rule)}.`;
    case 'read': return `Reading “${step.task.title}”.`;
    case 'delete_project': return `Deleted the project “${step.project.title}”.`;
    case 'archive_project': return `Archived “${step.project.title}”.`;
    case 'rename_project': return `Renamed the project “${step.project.title}” to “${step.name}”.`;
    case 'set_milestone':
      return step.milestoneName ? `Added “${step.task.title}” to ${step.milestoneName}.` : `Took “${step.task.title}” out of its milestone.`;
    case 'describe':
      if (!step.description) return `Cleared the description of “${step.task.title}”.`;
      return step.append ? `Added to the description of “${step.task.title}”.` : `Wrote the description of “${step.task.title}”.`;
    case 'list': return step.title;
  }
}
