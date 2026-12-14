import { randomUUID } from 'node:crypto';
import { TaskAgentRunScheduleSchema, type TaskAgentRun } from '@lucidity/shared';
import { turnRequestId } from '../turnIds.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { apiRequest } from '../client.js';

interface Task {
  agentRun?: TaskAgentRun;
  id: string;
  title: string;
  description: string | null;
  status: string | null;
  priority: number;
  position: number | null;
  taskNumber: number | null;
  dueDate: string | null;
  dueDatePrecision?: string | null;
  dueTimeZone?: string | null;
  completedAt: string | null;
  recurringFrequency: string | null;
  currentOccurrenceId?: string | null;
  reminderAt?: string | null;
  recurrenceTimeZone?: string | null;
  recurringReminder?: { daysBefore: number; time: string } | null;
  reviewedAt: string | null;
  projectId: string | null;
  parentTaskId: string | null;
  subtaskTotal?: number;
  subtaskCompleted?: number;
  assigneeId?: string | null;
  assignee?: { id: string; name: string; handle: string | null } | null;
  createdAt: string;
  updatedAt: string;
  /** Set on tasks made by voice in Fast AI. */
  captureContext?: { heard?: string; readBy?: 'phone' | 'jev' } | null;
}

interface Comment {
  id: string;
  content: string;
  source: string | null;
  createdAt: string;
}

interface TaskPage {
  tasks: Task[];
  total: number;
  hasMore: boolean;
}

// Keep list responses small while retaining the links needed to walk a task tree.
function taskPageData(page: TaskPage, offset = 0) {
  return {
    tasks: page.tasks.map((t) => ({
      id: t.id, title: t.title, taskNumber: t.taskNumber, status: t.status,
      projectId: t.projectId, parentTaskId: t.parentTaskId,
      subtaskTotal: t.subtaskTotal, subtaskCompleted: t.subtaskCompleted,
      priority: t.priority, position: t.position, assigneeId: t.assigneeId,
      assignee: t.assignee, dueDate: t.dueDate, reminderAt: t.reminderAt,
      recurringFrequency: t.recurringFrequency, currentOccurrenceId: t.currentOccurrenceId,
      createdAt: t.createdAt, updatedAt: t.updatedAt,
    })),
    total: page.total,
    hasMore: page.hasMore,
    nextOffset: page.hasMore ? offset + page.tasks.length : null,
  };
}

/** What a voice-made task was heard as, and whether the phone or Jev read it. */
function heardNote(t: Task): string | null {
  const heard = t.captureContext?.heard;
  if (!heard) return null;
  return `heard "${heard}" (read by ${t.captureContext?.readBy === 'jev' ? 'Jev' : 'the phone'})`;
}

function formatTask(t: Task): string {
  const statusMap: Record<string, string> = {
    completed: '[x]',
    blocked: '[!]',
    deferred: '[-]',
    in_progress: '[~]',
  };
  const status = statusMap[t.status ?? ''] ?? '[ ]';
  const num = t.taskNumber != null ? ` #${t.taskNumber}` : '';
  const due = t.dueDate
    ? ` (due: ${new Date(t.recurringFrequency || t.dueDatePrecision === 'date' && t.dueTimeZone === 'UTC'
      ? `${t.dueDate.slice(0, 10)}T12:00:00` : t.dueDate).toLocaleDateString()})`
    : '';
  const recurring = t.recurringFrequency ? ` 🔁${t.recurringFrequency}${t.currentOccurrenceId ? ` · occurrence_id: ${t.currentOccurrenceId}` : ''}` : '';
  const assignee = t.assignee ? ` · assigned to ${t.assignee.name}${t.assignee.handle ? ` (@${t.assignee.handle})` : ''} [${t.assignee.id}]`
    : t.assigneeId ? ` · assignee: ${t.assigneeId}` : '';
  const progress = t.subtaskTotal ? ` · subtasks: ${t.subtaskCompleted ?? 0}/${t.subtaskTotal} completed` : '';
  return `${status} ${t.title}${num}${due}${recurring}${assignee}${progress}`;
}

// Full multi-line rendering for a single task, including every field that the
// list/search summaries omit. Comments are inlined when provided.
function formatTaskDetail(t: Task, comments: Comment[]): string {
  const lines = [
    formatTask(t),
    `id: ${t.id}`,
    `status: ${t.status ?? 'pending'}    priority: ${t.priority}`,
  ];
  if (t.projectId) lines.push(`project: ${t.projectId}`);
  lines.push(`assignee_id: ${t.assigneeId ?? 'unassigned'}`);
  const heard = heardNote(t);
  if (heard) lines.push(heard);
  if (t.parentTaskId) lines.push(`parent task: ${t.parentTaskId}`);
  if (t.dueDate) lines.push(`due: ${new Date(t.dueDate).toLocaleDateString()}`);
  if (t.reminderAt) lines.push(`one-time reminder: ${t.reminderAt}`);
  if (t.recurringReminder) {
    const { daysBefore, time } = t.recurringReminder;
    lines.push(`repeating reminder: ${daysBefore} calendar day(s) before, ${time} (${t.recurrenceTimeZone ?? 'UTC'})${t.recurringFrequency ? '' : ' [inactive: task does not repeat]'}`);
  }
  if (t.status === 'completed' && t.completedAt)
    lines.push(`completed: ${new Date(t.completedAt).toLocaleString()}`);
  lines.push(`reviewed: ${t.reviewedAt ? 'yes' : 'no'}`);
  lines.push('', t.description?.trim() ? t.description : '(no description)');

  if (comments.length > 0) {
    lines.push('', `Comments (${comments.length}):`);
    for (const cmt of comments) {
      const who = cmt.source === 'claude' ? 'AI' : 'user';
      const when = new Date(cmt.createdAt).toLocaleString();
      lines.push(`  - [${when} · ${who}] ${cmt.content}`);
    }
  }

  return lines.join('\n');
}

async function resolveAssignee(id?: string | null, handle?: string): Promise<string | null | undefined> {
  if (handle === undefined) return id;
  if (id !== undefined) throw new Error('Choose assignee_id or assignee_handle.');
  const person = await apiRequest<{ id: string }>(`/api/users/by-handle/${encodeURIComponent(handle.replace(/^@/, ''))}`);
  return person.id;
}

export function registerTaskTools(server: McpServer) {
  server.tool(
    'get_task',
    'Get a task with its full fields, comments and first 50 direct subtasks when it has children. Follow subtasks.hasMore with list_tasks(parent_task_id, offset=nextOffset); get_task on each child reads its details and children. Identify by id or project_id + task_number.',
    {
      id: z.string().optional().describe('Task ID (UUID)'),
      project_id: z
        .string()
        .optional()
        .describe('Project ID — use with task_number'),
      task_number: z
        .number()
        .optional()
        .describe('Task number within the project (the #N shown in listings)'),
      include_subtasks: z.boolean().default(true).describe('Include the first page of direct children when present. False returns only the task and comments.'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ id, project_id, task_number, include_subtasks }) => {
      let taskId = id;

      if (!taskId) {
        if (!project_id || task_number === undefined) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: 'Provide either `id`, or both `project_id` and `task_number`.',
              },
            ],
          };
        }
        const params = new URLSearchParams({
          project_id,
          task_number: String(task_number),
        });
        const found = await apiRequest<{ tasks: Task[] }>(`/api/tasks?${params}`);
        if (!found.tasks.length) {
          return {
            isError: true,
            content: [
              {
                type: 'text' as const,
                text: `No task #${task_number} found in project ${project_id}.`,
              },
            ],
          };
        }
        taskId = found.tasks[0]!.id;
      }

      const [task, comments] = await Promise.all([
        apiRequest<Task>(`/api/tasks/${taskId}`),
        apiRequest<Comment[]>(`/api/tasks/${taskId}/comments`),
      ]);

      const subtasks = include_subtasks && (task.subtaskTotal ?? 0) > 0
        ? taskPageData(await apiRequest<TaskPage>(`/api/tasks?${new URLSearchParams({ parent_task_id: taskId, limit: '50' })}`))
        : undefined;
      let text = formatTaskDetail(task, comments);
      if (task.agentRun) text += `\nAgent run: ${task.agentRun.status} · ${task.agentRun.runAt} [${task.agentRun.id}]`;
      if (subtasks) {
        text += `\n\nDirect subtasks (${subtasks.tasks.length} of ${subtasks.total}):\n`;
        text += subtasks.tasks.map((child) => `- ${child.title}${child.taskNumber != null ? ` #${child.taskNumber}` : ''} [${child.id}] · ${child.status ?? 'pending'}${child.subtaskTotal ? ` · subtasks: ${child.subtaskCompleted ?? 0}/${child.subtaskTotal} completed` : ''}`).join('\n');
        text += `\nRead a child with get_task(id). ${subtasks.hasMore
          ? `More children: list_tasks(parent_task_id="${taskId}", offset=${subtasks.nextOffset}).`
          : 'All direct children are shown; nested children require a separate read.'}`;
      } else if (task.subtaskTotal) {
        text += `\n\nRead children with list_tasks(parent_task_id="${taskId}").`;
      }
      const data = { task, comments, ...(subtasks ? { subtasks } : {}) };

      return {
        structuredContent: data,
        content: [
          { type: 'text' as const, text },
          { type: 'text' as const, text: JSON.stringify(data) },
        ],
      };
    },
  );

  server.tool(
    'list_tasks',
    'List tasks with filtering and pagination, including parent IDs and child progress. parent_task_id returns direct children, not all descendants. Follow hasMore/nextOffset until exhausted. Default order: position then oldest-first; sort_by="created_desc" shows newest tasks and their creation dates.',
    {
      status: z
        .enum(['pending', 'in_progress', 'completed', 'blocked', 'deferred'])
        .optional()
        .describe('Filter by task status'),
      project_id: z.string().optional().describe('Filter by project ID'),
      parent_task_id: z.string().uuid().optional().describe('List direct subtasks of this task. Paginate until hasMore is false.'),
      open: z.boolean().optional().describe('Exclude completed tasks, retaining all other statuses.'),
      assignee_id: z.string().optional().describe('Filter by assigned user UUID, or "none" for unassigned. Use this or assignee_handle.'),
      assignee_handle: z.string().optional().describe('Filter by exact user handle, e.g. "preeti". Finds tasks assigned to that person within your accessible tasks. Use this or assignee_id.'),
      milestone_id: z.string().optional().describe('Filter by milestone ID'),
      project: z
        .string()
        .optional()
        .describe('Alias for project_id (project_id takes precedence)'),
      milestone: z
        .string()
        .optional()
        .describe('Alias for milestone_id (milestone_id takes precedence)'),
      task_number: z
        .number()
        .optional()
        .describe('Filter by task number within a project (use with project_id)'),
      root_only: z
        .boolean()
        .optional()
        .describe('Only show root tasks, exclude subtasks (default: false)'),
      due_before: z
        .string()
        .optional()
        .describe('Tasks due on or before this date (ISO 8601)'),
      due_after: z
        .string()
        .optional()
        .describe('Tasks due on or after this date (ISO 8601)'),
      created_after: z
        .string()
        .optional()
        .describe('Tasks created on or after this date/time (ISO 8601)'),
      created_before: z
        .string()
        .optional()
        .describe('Tasks created on or before this date/time (ISO 8601)'),
      spoken_only: z
        .boolean()
        .optional()
        .describe('Only tasks made by voice in Fast AI. Each row then shows what was heard, to compare with the title.'),
      sort_by: z
        .enum(['created_desc', 'created_asc', 'updated_desc'])
        .optional()
        .describe(
          'Sort order. Omit for the default (position, then oldest-first). "created_desc" = most recently added first.',
        ),
      limit: z
        .number()
        .int().min(1).max(200)
        .optional()
        .describe('Max results to return (default 50, max 200)'),
      offset: z
        .number()
        .int().min(0)
        .optional()
        .describe('Number of results to skip (default 0)'),
    },
    {
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    async ({ status, project_id, parent_task_id, open, assignee_id, assignee_handle, milestone_id, project, milestone, task_number, root_only, due_before, due_after, created_after, created_before, spoken_only, sort_by, limit, offset }) => {
      if (parent_task_id && root_only) {
        return { isError: true, content: [{ type: 'text' as const, text: 'Choose parent_task_id or root_only; direct children cannot also be root tasks.' }] };
      }
      const projectFilter = project_id ?? project;
      const milestoneFilter = milestone_id ?? milestone;
      const params = new URLSearchParams();
      if (status) params.set('status', status);
      if (parent_task_id) params.set('parent_task_id', parent_task_id);
      if (open) params.set('open', 'true');
      if (assignee_id !== undefined) params.set('assignee_id', assignee_id);
      if (assignee_handle !== undefined) params.set('assignee_handle', assignee_handle);
      if (projectFilter) params.set('project_id', projectFilter);
      if (milestoneFilter) params.set('milestone_id', milestoneFilter);
      if (task_number !== undefined) params.set('task_number', String(task_number));
      if (root_only) params.set('root_only', 'true');
      if (due_before) params.set('due_before', due_before);
      if (due_after) params.set('due_after', due_after);
      if (created_after) params.set('created_after', created_after);
      if (created_before) params.set('created_before', created_before);
      if (spoken_only) params.set('spoken', 'true');
      if (sort_by) params.set('sort_by', sort_by);
      if (limit !== undefined) params.set('limit', String(limit));
      if (offset !== undefined) params.set('offset', String(offset));

      const qs = params.toString();
      const result = await apiRequest<TaskPage>(
        `/api/tasks${qs ? `?${qs}` : ''}`,
      );

      // Surface the created date when the caller is browsing by recency, so they
      // don't have to decode it from the UUIDv7 id.
      const showCreated = Boolean(sort_by?.startsWith('created') || created_after || created_before);
      const summary =
        result.tasks.length === 0
          ? 'No tasks found.'
          : result.tasks
              .map((t) => {
                const created = showCreated
                  ? ` · created ${new Date(t.createdAt).toLocaleDateString()}`
                  : '';
                const heard = heardNote(t);
                return `- ${formatTask(t)} [${t.id}]${t.parentTaskId ? ` · parent: ${t.parentTaskId}` : ''}${created}${heard ? ` · ${heard}` : ''}`;
              })
              .join('\n');

      const data = taskPageData(result, offset);
      let text = `Found ${result.tasks.length} of ${result.total} task(s):\n\n${summary}`;
      if (result.hasMore) {
        text += `\n\nMore tasks available; repeat the same filters with offset=${data.nextOffset}.`;
      }

      return {
        structuredContent: data,
        content: [{ type: 'text' as const, text }, { type: 'text' as const, text: JSON.stringify(data) }],
      };
    },
  );

  server.tool(
    'create_task',
    'Create a new task. Set agent_run only when the person explicitly asks for a scheduled Code run. It inherits the repository and computer of this Code conversation. An ordinary reminder never runs an agent.',
    {
      title: z.string().describe('Task title'),
      agent_run: z.object({
        run_at: z.string().datetime({ offset: true }).describe('One-time start in ISO 8601 with an explicit UTC offset'),
        worktree: z.enum(['current', 'new']).default('current').describe('Reuse the current worktree or explicitly start a new one in this repository'),
      }).optional().describe('Schedule an authorized agent run from an active Code turn'),
      status: z.enum(['pending', 'in_progress', 'completed', 'blocked', 'deferred']).optional().describe('Initial status'),
      position: z.number().optional().describe('Manual sort position; use reorder_tasks for a whole sibling list.'),
      assignee_id: z.string().uuid().nullable().optional().describe('Assigned user UUID; null leaves the task unassigned.'),
      assignee_handle: z.string().optional().describe('Assign by exact handle, e.g. "preeti". Use this or assignee_id.'),
      description: z.string().optional().describe('Task description (supports markdown)'),
      project_id: z.string().nullable().optional().describe('Project ID to assign to; null puts the task in Inbox'),
      milestone_id: z
        .string()
        .nullable()
        .optional()
        .describe('Milestone ID to assign to'),
      parent_task_id: z
        .string()
        .optional()
        .describe('Parent task ID. Also supply the parent\'s project_id, or omit project_id for an Inbox parent.'),
      due_date: z
        .string()
        .nullable()
        .optional()
        .describe('Due date in ISO 8601 format (e.g. 2025-01-15)'),
      priority: z
        .number()
        .optional()
        .describe('Priority (1-1000, default 500)'),
      recurrence_time_zone: z.string().optional().describe('Fixed IANA timezone for repetition, e.g. Asia/Kolkata'),
      recurrence_anchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('Date-only schedule anchor; original day is preserved across month-end clamping'),
      reminder_at: z.string().nullable().optional().describe('One-time reminder instant in ISO 8601; null clears it'),
      recurring_reminder: z.object({ daysBefore: z.number().int().min(0).max(31), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) }).nullable().optional().describe('Explicit repeating reminder, e.g. daysBefore=1 and time=22:00. Uses recurrence_time_zone. Null turns it off.'),
      recurring_frequency: z
        .enum(['daily', 'weekly', 'monthly', 'yearly'])
        .nullable()
        .optional()
        .describe('Recurring frequency (requires due_date)'),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({
      title,
      agent_run,
      status,
      position,
      assignee_id,
      assignee_handle,
      description,
      project_id,
      milestone_id,
      parent_task_id,
      due_date,
      priority,
      recurring_frequency, recurrence_time_zone, recurrence_anchor, reminder_at, recurring_reminder,
    }) => {
      // MCP/Watch tasks have already been interpreted by the caller. Do not
      // charge a second AI operation or invent a recording time/timezone.
      const body: Record<string, unknown> = { title };
      if (agent_run) {
        const context = process.env.LUCIDITY_TASK_RUN_CONTEXT;
        const inherited = context ? JSON.parse(context) : null;
        if (!inherited || !turnRequestId('taskSchedule'))
          throw new Error('Schedule this task from a Code conversation during a turn started by the account owner.');
        if (agent_run.worktree === 'current' && !inherited.workerId)
          throw new Error('Select a worktree in Code or request a new worktree.');
        body.agentRun = {
          scheduleKey: randomUUID(),
          schedule: TaskAgentRunScheduleSchema.parse({
            computerId: inherited.computerId, repoId: inherited.repoId,
            workerId: agent_run.worktree === 'current' ? inherited.workerId : undefined,
            runAt: agent_run.run_at,
          }),
        };
      }
      if (status !== undefined) body['status'] = status;
      if (position !== undefined) body['position'] = position;
      const assigneeId = await resolveAssignee(assignee_id, assignee_handle);
      if (assigneeId !== undefined) body['assigneeId'] = assigneeId;
      if (description) body['description'] = description;
      if (project_id !== undefined) body['projectId'] = project_id;
      if (milestone_id !== undefined) body['milestoneId'] = milestone_id;
      if (parent_task_id) body['parentTaskId'] = parent_task_id;
      if (due_date !== undefined) body['dueDate'] = due_date;
      if (priority !== undefined) body['priority'] = priority;
      if (recurring_frequency !== undefined)
        body['recurringFrequency'] = recurring_frequency;

      if (recurrence_time_zone !== undefined) body['recurrenceTimeZone'] = recurrence_time_zone;
      if (recurrence_anchor !== undefined) body['recurrenceAnchor'] = recurrence_anchor;
      if (reminder_at !== undefined) body['reminderAt'] = reminder_at;
      if (recurring_reminder !== undefined) body['recurringReminder'] = recurring_reminder;
      const task = await apiRequest<Task>(agent_run ? '/api/tasks/scheduled-agent' : '/api/tasks', {
        method: 'POST',
        body: JSON.stringify(body),
      });

      if (agent_run && !task.agentRun) throw new Error('The server did not return a scheduled run. Check the saved task before retrying.');
      return {
        ...(task.agentRun ? { structuredContent: { task } } : {}),
        content: [
          {
            type: 'text' as const,
            text: `Created task: ${formatTask(task)} [${task.id}]` +
              (task.agentRun ? ` · Agent run ${task.agentRun.id} scheduled for ${task.agentRun.runAt}` : ''),
          },
        ],
      };
    },
  );

  server.tool(
    'update_task',
    'Update an existing task.',
    {
      id: z.string().describe('Task ID to update'),
      assignee_id: z.string().uuid().nullable().optional().describe('Assigned user UUID from task listings; null removes the assignment.'),
      assignee_handle: z.string().optional().describe('Assign by exact handle, e.g. "preeti". Use this or assignee_id.'),
      title: z.string().optional().describe('New title'),
      description: z.string().nullable().optional().describe('New description (supports markdown); null clears it'),
      status: z
        .enum(['pending', 'in_progress', 'completed', 'blocked', 'deferred'])
        .optional()
        .describe('New status'),
      project_id: z.string().nullable().optional().describe('New project ID; null moves to Inbox. Clear milestone_id when changing projects.'),
      parent_task_id: z.string().uuid().nullable().optional().describe('New parent task; null detaches this task. The API validates hierarchy and access.'),
      position: z.number().optional().describe('Manual sort position; use reorder_tasks for a whole sibling list.'),
      milestone_id: z
        .string()
        .nullable()
        .optional()
        .describe('New milestone ID (use empty string to unset)'),
      due_date: z
        .string()
        .nullable()
        .optional()
        .describe('New due date in ISO 8601 format'),
      priority: z.number().optional().describe('New priority (1-1000)'),
      recurrence_time_zone: z.string().optional().describe('Fixed IANA timezone for repetition, e.g. Asia/Kolkata'),
      recurrence_anchor: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullable().optional().describe('Date-only schedule anchor; original day is preserved across month-end clamping'),
      reminder_at: z.string().nullable().optional().describe('One-time reminder instant in ISO 8601; null clears it'),
      recurring_reminder: z.object({ daysBefore: z.number().int().min(0).max(31), time: z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/) }).nullable().optional().describe('Explicit repeating reminder, e.g. daysBefore=1 and time=22:00. Uses recurrence_time_zone. Null turns it off.'),
      recurring_frequency: z
        .enum(['daily', 'weekly', 'monthly', 'yearly'])
        .optional()
        .nullable().describe('New recurring frequency; null stops future occurrences'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({
      id,
      assignee_id,
      assignee_handle,
      title,
      description,
      status,
      project_id,
      parent_task_id,
      position,
      milestone_id,
      due_date,
      priority,
      recurring_frequency, recurrence_time_zone, recurrence_anchor, reminder_at, recurring_reminder,
    }) => {
      const body: Record<string, unknown> = {};
      const assigneeId = await resolveAssignee(assignee_id, assignee_handle);
      if (assigneeId !== undefined) body['assigneeId'] = assigneeId;
      if (title) body['title'] = title;
      if (description !== undefined) body['description'] = description;
      if (status) body['status'] = status;
      if (project_id !== undefined) body['projectId'] = project_id;
      if (parent_task_id !== undefined) body['parentTaskId'] = parent_task_id;
      if (position !== undefined) body['position'] = position;
      if (milestone_id !== undefined)
        body['milestoneId'] = milestone_id || null;
      if (due_date !== undefined) body['dueDate'] = due_date;
      if (priority !== undefined) body['priority'] = priority;
      if (recurring_frequency !== undefined)
        body['recurringFrequency'] = recurring_frequency;

      if (recurrence_time_zone !== undefined) body['recurrenceTimeZone'] = recurrence_time_zone;
      if (recurrence_anchor !== undefined) body['recurrenceAnchor'] = recurrence_anchor;
      if (reminder_at !== undefined) body['reminderAt'] = reminder_at;
      if (recurring_reminder !== undefined) body['recurringReminder'] = recurring_reminder;
      const task = await apiRequest<Task>(`/api/tasks/${id}`, {
        method: 'PATCH',
        body: JSON.stringify(body),
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Updated task: ${formatTask(task)} [${task.id}]`,
          },
        ],
      };
    },
  );

  server.tool(
    'complete_task',
    'Set task completion to a desired state (default completed). For repeating tasks, provide the selected occurrence_id from get_task. Completion retains history and advances the same task; retry with the SAME occurrence_id, never fetch the next one for a retry.',
    {
      id: z.string().describe('Task ID'),
      state: z.enum(['pending', 'completed']).default('completed').describe('pending undoes the selected completion'),
      occurrence_id: z.string().uuid().optional().describe('Required for a repeating task'),
    },
    { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
    async ({ id, state, occurrence_id }) => {
      const task = await apiRequest<Task>(`/api/tasks/${id}/complete`, {
        method: 'PATCH', body: JSON.stringify({ state, occurrenceId: occurrence_id }),
      });
      return { content: [{ type: 'text' as const,
        text: `${state === 'completed' ? 'Completed' : 'Reopened'}${occurrence_id ? ` occurrence ${occurrence_id}` : ' task'}: ${formatTask(task)} [${task.id}]`,
      }] };
    },
  );

  server.tool(
    'delete_task',
    'Move a task and its subtasks to Trash. Restore is available for 30 days; task numbers are never reused.',
    {
      id: z.string().describe('Task ID to delete'),
    },
    {
      readOnlyHint: false,
      destructiveHint: true,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ id }) => {
      await apiRequest(`/api/tasks/${id}`, { method: 'DELETE' });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Moved task ${id} and its subtasks to Trash. Restore is available for 30 days.`,
          },
        ],
      };
    },
  );

  server.tool(
    'mark_task_reviewed',
    'Mark a task as reviewed by AI. Sets reviewedAt timestamp so it won\'t appear in unreviewed lists.',
    {
      id: z.string().describe('Task ID to mark as reviewed'),
    },
    {
      readOnlyHint: false,
      destructiveHint: false,
      idempotentHint: false,
      openWorldHint: false,
    },
    async ({ id }) => {
      const task = await apiRequest<Task>(`/api/tasks/${id}/review`, {
        method: 'PATCH',
      });

      return {
        content: [
          {
            type: 'text' as const,
            text: `Marked as reviewed: ${formatTask(task)} [${task.id}]`,
          },
        ],
      };
    },
  );
}
