import { z } from 'zod';
import {
  CreateTaskSchema, UpdateTaskSchema, TaskSchema, ProjectSchema, MilestoneSchema,
  CommentSchema, CreateProjectSchema, CreateMilestoneSchema, TaskEventSchema, TASK_IDENTIFIER_PATTERN,
  type Task, type Project, type Milestone, type Comment, type CreateTask, type UpdateTask, type TaskActivityPage,
} from '@lucidity/shared';

export interface TaskFilter {
  projectId?: string | null; milestoneId?: string; parentTaskId?: string;
  open?: boolean; dueBefore?: string; offset?: number;
}
export interface TaskPage { tasks: Task[]; total: number; hasMore: boolean }
export interface TaskRequests {
  taskList: { input: TaskFilter; output: TaskPage };
  taskSearch: { input: { query: string }; output: Task[] };
  taskGet: { input: { id: string }; output: Task };
  taskResolve: { input: { identifier: string }; output: Task };
  taskCreate: { input: CreateTask; output: Task };
  taskUpdate: { input: { id: string; changes: UpdateTask }; output: Task };
  taskComplete: { input: { id: string; state: 'pending' | 'completed'; occurrenceId?: string }; output: Task };
  taskDelete: { input: { id: string }; output: void };
  taskProjects: { input: void; output: Project[] };
  taskProjectCreate: { input: { name: string }; output: Project };
  taskMilestones: { input: { projectId: string }; output: Milestone[] };
  taskMilestoneCreate: { input: { projectId: string; name: string }; output: Milestone };
  taskActivity: { input: { id: string; cursor?: string }; output: TaskActivityPage };
  taskComments: { input: { id: string }; output: Comment[] };
  taskCommentCreate: { input: { id: string; draftId: string; content: string }; output: Comment };
}
const identifier = z.uuid();
const idInput = z.object({ id: identifier }).strict();
const inputs = {
  taskList: z.object({ projectId: identifier.nullable().optional(), milestoneId: identifier.optional(),
    parentTaskId: identifier.optional(), open: z.boolean().optional(),
    dueBefore: z.iso.datetime().optional(), offset: z.number().int().min(0).max(1_000_000).optional() }).strict(),
  taskSearch: z.object({ query: z.string().trim().min(1).max(500) }).strict(),
  taskGet: idInput,
  taskResolve: z.object({ identifier: z.string().regex(TASK_IDENTIFIER_PATTERN) }).strict(),
  taskCreate: CreateTaskSchema.strict(),
  taskUpdate: z.object({ id: identifier, changes: UpdateTaskSchema.strict() }).strict(),
  taskComplete: z.object({ id: identifier, state: z.enum(['pending', 'completed']), occurrenceId: identifier.optional() }).strict(),
  taskDelete: idInput,
  taskProjects: z.void(),
  taskProjectCreate: z.object({ name: z.string().trim().min(1).max(255) }).strict(),
  taskMilestones: z.object({ projectId: identifier }).strict(),
  taskMilestoneCreate: z.object({ projectId: identifier, name: z.string().trim().min(1).max(255) }).strict(),
  taskActivity: idInput.extend({ cursor: z.string().max(500).optional() }),
  taskComments: idInput,
  taskCommentCreate: z.object({ id: identifier, draftId: z.uuidv7(), content: z.string().trim().min(1).max(100_000) }).strict(),
};
export const taskMethods = new Set(Object.keys(inputs));

/** Only these account operations cross IPC. Credentials and arbitrary URLs never do. */
export class TaskService {
  constructor(private readonly options: {
    apiUrl: string;
    session: () => { accountId: string; credential: string } | undefined;
    fetch?: typeof fetch;
  }) {}

  async call(method: string, value: unknown): Promise<unknown> {
    if (!Object.hasOwn(inputs, method)) throw Error('Unsupported task operation.');
    const key = method as keyof TaskRequests;
    const input = inputs[key].parse(value) as never;
    const session = this.options.session();
    if (!session) throw Error('Sign in to use Tasks.');
    let endpoint = '/api/tasks', verb = 'GET', body: unknown;
    const { id } = (input ?? {}) as { id?: string };
    switch (key) {
      case 'taskList': {
        const filter = input as TaskFilter, query = new URLSearchParams({ limit: '100', offset: String(filter.offset ?? 0), sort_by: 'updated_desc' });
        if (!filter.parentTaskId) query.set('root_only', 'true');
        if (filter.projectId !== undefined) query.set('project_id', filter.projectId ?? 'none');
        if (filter.milestoneId) query.set('milestone_id', filter.milestoneId);
        if (filter.parentTaskId) query.set('parent_task_id', filter.parentTaskId);
        if (filter.open) query.set('open', 'true');
        if (filter.dueBefore) query.set('due_before', filter.dueBefore);
        endpoint += `?${query}`; break;
      }
      case 'taskSearch': endpoint = `/api/search?${new URLSearchParams({ q: (input as { query: string }).query })}`; break;
      case 'taskGet': endpoint += `/${id}`; break;
      case 'taskResolve': endpoint += `/by-identifier/${encodeURIComponent((input as { identifier: string }).identifier)}`; break;
      case 'taskCreate': verb = 'POST'; body = input; break;
      case 'taskUpdate': endpoint += `/${id}`; verb = 'PATCH'; body = (input as { changes: UpdateTask }).changes; break;
      case 'taskComplete': endpoint += `/${id}/complete`; verb = 'PATCH'; body = { ...(input as object), id: undefined }; break;
      case 'taskDelete': endpoint += `/${id}`; verb = 'DELETE'; break;
      case 'taskProjects': endpoint = '/api/projects'; break;
      case 'taskProjectCreate': endpoint = '/api/projects'; verb = 'POST'; body = CreateProjectSchema.parse(input); break;
      case 'taskMilestones': endpoint = `/api/milestones?${new URLSearchParams({ project_id: (input as { projectId: string }).projectId })}`; break;
      case 'taskMilestoneCreate': endpoint = '/api/milestones'; verb = 'POST'; body = CreateMilestoneSchema.parse(input); break;
      case 'taskActivity': {
        const { cursor } = input as TaskRequests['taskActivity']['input'];
        const query = new URLSearchParams({ limit: '50' });
        if (cursor) query.set('cursor', cursor);
        endpoint += `/${id}/activity?${query}`;
        break;
      }
      case 'taskComments': endpoint += `/${id}/comments`; break;
      case 'taskCommentCreate': {
        endpoint += `/${id}/comments`; verb = 'POST';
        const draft = input as { draftId: string; content: string };
        body = { id: draft.draftId, content: draft.content, source: 'user', invokeLucid: false }; break;
      }
    }
    const response = await (this.options.fetch ?? fetch)(new URL(endpoint, this.options.apiUrl), {
      method: verb, headers: { Authorization: `Bearer ${session.credential}`, 'Content-Type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }), redirect: 'error', signal: AbortSignal.timeout(30_000),
    });
    const result = response.status === 204 ? undefined : await response.json().catch(() => undefined);
    const current = this.options.session();
    if (current?.accountId !== session.accountId || current?.credential !== session.credential)
      throw Error('Account changed. Reload Tasks before continuing.');
    if (key === 'taskResolve' && response.status === 404) throw Error('This task was deleted or your account does not have access.');
    if (key === 'taskResolve' && response.status === 409) throw Error(`${(input as { identifier: string }).identifier} matches tasks in more than one project.`);
    if (!response.ok) throw Error(typeof result?.error === 'string' ? result.error.slice(0, 500) : `Tasks request failed (${response.status}).`);
    switch (key) {
      case 'taskList': return z.object({ tasks: z.array(TaskSchema), total: z.number(), hasMore: z.boolean() }).parse(result);
      case 'taskSearch': return z.object({ tasks: z.array(TaskSchema) }).parse(result).tasks;
      case 'taskProjects': return z.array(ProjectSchema).parse(result);
      case 'taskProjectCreate': return ProjectSchema.parse(result);
      case 'taskMilestones': return z.array(MilestoneSchema).parse(result);
      case 'taskMilestoneCreate': return MilestoneSchema.parse(result);
      case 'taskActivity': return z.object({ events: z.array(TaskEventSchema), nextCursor: z.string().nullable() }).parse(result);
      case 'taskComments': return z.array(CommentSchema).parse(result);
      case 'taskCommentCreate': return CommentSchema.parse(result);
      case 'taskResolve': {
        const resolved = z.object({ task: TaskSchema, matchedOn: z.string() }).parse(result);
        // The identifier may have moved projects, but the answer must be for the one that was asked for.
        if (resolved.matchedOn !== (input as { identifier: string }).identifier) throw Error('This task could not be opened.');
        return resolved.task;
      }
      case 'taskDelete': return;
      default: return TaskSchema.parse(result);
    }
  }
}
