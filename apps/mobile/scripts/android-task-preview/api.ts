import type { Task, Project, Comment, TaskEvent, TaskOccurrence, GoalDetail } from '@lucidity/shared';

// Synthetic, isolated data. The preview never connects to Lucidity or Clerk.
export const me = {
  id: '01a00000-0000-7000-8000-000000000001',
  name: 'Alex Morgan',
  handle: 'alex',
  avatarUrl: null,
};
const now = new Date();
const goals: GoalDetail[] = ['Launch Lucidity in October', 'Build a calmer daily routine'].map((title, index) => ({
  goal: {
    id: `01a00000-0000-7000-8000-00000000001${index}`,
    title, status: 'active', tracking: true, reviews: ['weekly', 'monthly'], revision: 0,
    timeframe: { start: '2026-10-01', end: '2026-10-31', precision: 'month', timeZone: 'Asia/Kolkata' },
    createdAt: now.toISOString(), updatedAt: now.toISOString(),
  },
  links: [], checks: [], actions: [],
}));
export const projects: Project[] = [
  {
    id: 'preview-project',
    userId: me.id,
    organizationId: null,
    key: 'APP',
    previousKeys: [],
    name: 'Lucidity',
    description: null,
    color: null,
    isArchived: false,
    aiReviewDepth: 'light',
    visibility: 'private',
    userAccess: 'owner',
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'other-project',
    userId: me.id,
    organizationId: null,
    key: 'REL',
    previousKeys: [],
    name: 'Release checklist',
    description: null,
    color: null,
    isArchived: false,
    aiReviewDepth: 'light',
    visibility: 'shared',
    userAccess: 'edit',
    createdAt: now,
    updatedAt: now,
  },
];
const base: Task = {
  id: '01a00000-0000-7000-8000-000000000002',
  userId: me.id,
  projectId: projects[0].id,
  parentTaskId: null,
  title: 'Polish the task sheet',
  description:
    'Bring the everyday details closer. Keep **every task option** familiar, quick, and easy to reach.',
  status: 'in_progress',
  priority: 700,
  assigneeId: me.id,
  milestoneId: 'preview-milestone',
  dueDate: new Date(2026, 8, 28),
  reminderAt: new Date(2026, 8, 27, 15, 30),
  recurringFrequency: 'weekly',
  taskNumber: 42,
  previousIdentifiers: ['MOB-12'],
  position: 0,
  reviewedAt: null,
  activeTimerStartedAt: null,
  totalElapsedSeconds: 0,
  completedAt: null,
  createdAt: now,
  updatedAt: now,
};
export let tasks: Task[] = [
  base,
  {
    ...base,
    id: 'child-one',
    title: 'Refine spacing and hierarchy',
    description: 'Verify on a device.',
    parentTaskId: base.id,
    taskNumber: 43,
    status: 'pending',
    position: 1,
    previousIdentifiers: [],
  },
  {
    ...base,
    id: 'child-two',
    title: 'Restore every task option',
    description: null,
    parentTaskId: base.id,
    taskNumber: 44,
    status: 'completed',
    position: 2,
    previousIdentifiers: [],
  },
  {
    ...base,
    id: 'grandchild',
    title: 'Confirm reminder time',
    parentTaskId: 'child-one',
    taskNumber: 45,
    position: 3,
    previousIdentifiers: [],
  },
  {
    ...base,
    id: 'candidate-parent',
    title: 'Beta release',
    parentTaskId: null,
    taskNumber: 46,
    position: 4,
    previousIdentifiers: [],
  },
  {
    ...base,
    id: 'empty-task',
    title: 'Test 1',
    description: null,
    taskNumber: 47,
    status: 'pending',
    assigneeId: null,
    milestoneId: null,
    dueDate: null,
    reminderAt: null,
    recurringFrequency: null,
    previousIdentifiers: [],
  },
];
export const birthday: Task = {
  ...base, id: '01a00000-0000-7000-8000-000000000020', title: 'Annual birthday preview',
  description: 'Synthetic reminder fixture. No real birthday task is changed.',
  taskNumber: 48, parentTaskId: null, status: 'pending', previousIdentifiers: [],
  dueDate: new Date('2027-09-25T00:00:00Z'), reminderAt: null,
  recurringFrequency: 'yearly', recurrenceTimeZone: 'Asia/Kolkata', recurrenceAnchor: '2026-09-25',
  recurrenceVersion: 1, currentOccurrenceId: '01a00000-0000-7000-8000-000000000021',
  recurringReminder: { daysBefore: 1, time: '22:00' },
};
tasks.push(birthday);
const occurrences: TaskOccurrence[] = [2027, 2028, 2029].map((year, index) => ({
  id: `01a00000-0000-7000-8000-00000000002${index + 1}`, taskId: birthday.id,
  version: 1, ordinal: index + 1, scheduledDate: `${year}-09-25`, dueDate: `${year}-09-25`,
  state: 'pending', reminderAt: new Date(`${year}-09-24T16:30:00Z`),
  oneTimeReminderAt: null, completedAt: null, createdAt: now,
}));
occurrences.push({
  ...occurrences[0], id: '01a00000-0000-7000-8000-000000000019', ordinal: 0,
  scheduledDate: '2026-09-25', dueDate: '2026-09-25', state: 'completed',
  reminderAt: null, completedAt: new Date('2026-09-25T16:30:00Z'),
});
function changeOccurrence(task: Task, id: string, patch: Partial<TaskOccurrence>) {
  const row = occurrences.find((occurrence) => occurrence.taskId === task.id && occurrence.id === id);
  if (!row) throw new Error('Occurrence not found');
  Object.assign(row, patch, { completedAt: patch.state === 'completed' ? new Date() : null });
  const next = occurrences.find((occurrence) => occurrence.taskId === task.id && occurrence.state === 'pending');
  Object.assign(task, { currentOccurrenceId: next?.id ?? null, dueDate: next ? new Date(`${next.dueDate}T00:00:00Z`) : task.dueDate, status: 'pending' });
  return { task, occurrence: row };
}
export let comments: Comment[] = [
  {
    id: '01a00000-0000-7000-8000-000000000031',
    taskId: base.id,
    userId: me.id,
    content:
      'The **Android checklist** is ready.\n\nPlease verify the reminder before release.',
    source: 'user',
    authorKind: 'human',
    authorName: me.name,
    authorHandle: me.handle,
    authorAvatarUrl: null,
    createdAt: new Date(now.getTime() - 2700000),
    updatedAt: now,
  },
  {
    id: '01a00000-0000-7000-8000-000000000034',
    agentProvider: 'claude',
    agentModel: 'Claude Opus 5.5',
    agentClient: 'Conductor',
    taskId: base.id,
    userId: 'collaborator',
    content: 'Reviewed the subtasks and linked the milestone.',
    source: 'claude',
    authorKind: 'agent',
    authorName: 'Sam Lee',
    authorHandle: 'sam',
    authorAvatarUrl: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: '01a00000-0000-7000-8000-000000000032',
    taskId: base.id,
    userId: me.id,
    content: 'Checked the Android controls and larger text layout.',
    source: 'claude',
    authorKind: 'agent',
    agentProvider: 'codex',
    agentModel: 'GPT-6 Astra',
    agentClient: 'Conductor',
    authorName: me.name,
    authorHandle: me.handle,
    authorAvatarUrl: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: '01a00000-0000-7000-8000-000000000033',
    taskId: base.id,
    userId: 'collaborator',
    content: 'Earlier AI comment; the provider was not recorded.',
    source: 'claude',
    authorKind: 'agent',
    authorName: 'Sam Lee',
    authorHandle: 'sam',
    authorAvatarUrl: null,
    createdAt: now,
    updatedAt: now,
  },
];
const activity: TaskEvent[] = [
  {
    id: '01a00000-0000-7000-8000-000000000003', taskId: base.id,
    actorId: me.id, actorKind: 'human', actorName: me.name, actorHandle: me.handle,
    agentProvider: null, agentModel: null, agentClient: null,
    type: 'created', changes: [], createdAt: new Date(now.getTime() - 3600000),
  },
  {
    id: '01a00000-0000-7000-8000-000000000004', taskId: base.id,
    actorId: me.id, actorKind: 'human', actorName: me.name, actorHandle: me.handle,
    agentProvider: null, agentModel: null, agentClient: null,
    type: 'updated', changes: [
      { field: 'dueDate', from: '2026-09-27T00:00:00Z', to: '2026-09-28T00:00:00Z' },
      { field: 'reminderAt', from: null, to: '2026-09-27T10:00:00Z' },
    ], createdAt: new Date(now.getTime() - 1800000),
  },
];
export let failNextSave = false;
export function rejectNextSave() {
  failNextSave = true;
}
export const events: { method: string; path: string; body: unknown }[] = [];

export async function apiClient<T>(path: string, options?: RequestInit): Promise<T> {
  const method = options?.method ?? 'GET';
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (method !== 'GET') {
    events.push({ method, path, body });
    console.log('TASK_PREVIEW_WRITE', JSON.stringify(events.at(-1)));
    if (failNextSave) {
      failNextSave = false;
      throw new Error('Preview: connection interrupted. Your changes were not saved.');
    }
  }
  const url = new URL(path, 'https://preview.invalid');
  let result: unknown;
  if (url.pathname === '/api/users/me') result = me;
  else if (method === 'GET' && /^\/api\/task-agent-runs\/task\/[^/]+$/.test(url.pathname)) result = null;
  else if (url.pathname === '/api/goals') result = { goals, refreshedAt: new Date().toISOString() };
  else if (/^\/api\/goals\/[^/]+\/links$/.test(url.pathname)) {
    const detail = goals.find((item) => item.goal.id === url.pathname.split('/')[3]);
    if (!detail) throw new Error('Goal not found');
    if (body.revision !== detail.goal.revision) throw new Error('Goal changed. Try again.');
    const task = tasks.find((item) => item.id === body.id);
    if (!task) throw new Error('Task not found');
    detail.links = [...detail.links.filter((item) => item.id !== body.id || item.kind !== body.kind), {
      ...body, title: task.title, available: true, updatedAt: new Date().toISOString(),
    }];
    detail.goal.revision++;
    result = detail;
  }
  else if (url.pathname === '/api/projects') result = projects;
  else if (/^\/api\/projects\/[^/]+$/.test(url.pathname)) {
    result = projects.find((project) => project.id === url.pathname.split('/')[3]);
    if (!result) throw new Error('Project not found');
  }
  else if (/^\/api\/projects\/[^/]+\/members$/.test(url.pathname))
    result = [
      {
        userId: 'collaborator',
        name: 'Sam Lee',
        handle: 'sam',
        avatarUrl: null,
        access: 'edit',
      },
    ];
  else if (url.pathname === '/api/milestones')
    result = [
      {
        id: 'preview-milestone',
        name: 'Public beta',
        projectId: projects[0].id,
      },
    ];
  else if (url.pathname === '/api/tasks/reorder') {
    body.taskIds.forEach((id: string, index: number) => {
      const task = tasks.find((row) => row.id === id);
      if (task) task.position = index;
    });
    tasks.sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
    result = { updated: body.taskIds.length };
  } else if (url.pathname === '/api/tasks') {
    if (method === 'POST') {
      const created = {
        ...base,
        ...body,
        description: null,
        taskNumber: 50 + tasks.length,
        previousIdentifiers: [],
        assigneeId: null,
        milestoneId: null,
        dueDate: null,
        reminderAt: null,
        recurringFrequency: null,
        position: tasks.length,
      };
      tasks.push(created);
      result = created;
    } else {
      const scope = url.searchParams.get('project_id');
      const rows = tasks.filter(
        (task) => !task.deletedAt && (!scope || task.projectId === (scope === 'none' ? null : scope)),
      );
      result = { tasks: rows, total: rows.length, hasMore: false };
    }
  } else if (url.pathname === '/api/tasks/trash') {
    result = { tasks: tasks.filter((task) => task.deletedAt), hasMore: false };
  } else if (url.pathname.endsWith('/permanent')) {
    const id = url.pathname.split('/')[3];
    const current = tasks.find((task) => task.id === id);
    if (!current?.deletedAt || current.deletionBatchId !== body.deletionBatchId) throw new Error('Refresh Trash before continuing.');
    const ids = new Set([id]);
    let previousSize = 0;
    while (previousSize !== ids.size) {
      previousSize = ids.size;
      tasks.forEach((task) => { if (task.parentTaskId && ids.has(task.parentTaskId)) ids.add(task.id); });
    }
    tasks = tasks.filter((task) => !ids.has(task.id));
    comments = comments.filter((comment) => !ids.has(comment.taskId));
    result = { deletedIds: [...ids] };
  } else if (url.pathname.endsWith('/restore')) {
    const id = url.pathname.split('/')[3];
    const current = tasks.find((task) => task.id === id);
    if (!current) throw new Error('404: Task not found');
    const restored = tasks.filter((task) => task.deletionBatchId === current.deletionBatchId && task.deletedAt);
    restored.forEach((task) => { task.deletedAt = null; task.deletionBatchId = null; });
    result = { task: current, tasks: restored.length ? restored : [current], restoredIds: restored.map((task) => task.id) };
  } else if (url.pathname.includes('/occurrences')) {
    const [, , , taskId, , occurrenceId] = url.pathname.split('/');
    const task = tasks.find((row) => row.id === taskId && !row.deletedAt);
    if (!task) throw new Error('Task not found');
    result = method === 'PATCH' ? changeOccurrence(task, occurrenceId, body)
      : occurrenceId ? occurrences.find((row) => row.id === occurrenceId && row.taskId === taskId)
      : { occurrences: occurrences.filter((row) => row.taskId === taskId), hasMore: false };
  } else if (url.pathname.endsWith('/activity')) {
    result = { events: activity.filter((row) => row.taskId === url.pathname.split('/')[3]), nextCursor: null };
  } else if (url.pathname.includes('/comments')) {
    const [, , , taskId, , commentId] = url.pathname.split('/');
    if (method === 'POST') {
      const comment = {
        ...comments[0],
        id: `comment-${Date.now()}`,
        userId: me.id,
        taskId,
        content: body.content,
        authorKind: 'human',
        source: 'user',
        authorHandle: me.handle,
        authorName: me.name,
        createdAt: new Date(),
      } as Comment;
      comments.push(comment);
      result = comment;
    } else if (method === 'DELETE') {
      comments = comments.filter((row) => row.id !== commentId);
    } else if (commentId) {
      result = comments.find((row) => row.taskId === taskId && row.id === commentId);
      if (!result) throw new ApiError('Comment not found', 404);
    } else result = comments.filter((row) => row.taskId === taskId);
  } else if (url.pathname.startsWith('/api/tasks/')) {
    const id = url.pathname.split('/')[3];
    const current = tasks.find((row) => row.id === id);
    if (!current) throw new Error('404: Task not found');
    if (method === 'DELETE') {
      const ids = new Set([id]);
      let found = true;
      while (found) {
        found = false;
        for (const task of tasks) if (task.parentTaskId && ids.has(task.parentTaskId) && !ids.has(task.id)) {
          ids.add(task.id); found = true;
        }
      }
      tasks.filter((task) => ids.has(task.id) && !task.deletedAt).forEach((task) => {
        task.deletedAt = new Date(); task.deletionBatchId = id;
      });
    }
    else {
      if (current.deletedAt) throw new Error('404: Task not found');
      if (url.pathname.endsWith('/complete') && body.occurrenceId) {
        return JSON.parse(JSON.stringify(changeOccurrence(current, body.occurrenceId, { state: body.state }).task));
      }
      const patch = url.pathname.endsWith('/complete')
        ? { status: body.state ?? (current.status === 'completed' ? 'pending' : 'completed') }
        : body;
      if (patch.recurringFrequency === null) {
        patch.currentOccurrenceId = null; patch.recurringReminder = null; patch.reminderAt = null;
        occurrences.filter((row) => row.taskId === current.id && row.state === 'pending').forEach((row) => { row.state = 'cancelled'; });
      }
      if (patch.projectId !== undefined && patch.projectId !== current.projectId)
        patch.taskNumber = patch.projectId ? 60 : null;
      Object.assign(current, patch);
      result = current;
    }
  } else throw new Error(`Unhandled preview request: ${method} ${path}`);
  return result === undefined ? (undefined as T) : JSON.parse(JSON.stringify(result));
}

export class ApiError extends Error { constructor(message: string, public status: number) { super(message); } }

export function seedTrashFixture() {
  tasks = [{ ...base, title: 'Trash fixture parent', deletedAt: new Date('2026-10-25T12:00:00Z'), deletionBatchId: '01900000-0000-7000-8000-00000000abcd', taskNumber: 42, parentTaskId: null } as Task];
}
