import type { Task, Project, Comment, TaskEvent } from '@lucidity/shared';

// Synthetic, isolated data. The preview never connects to Lucidity or Clerk.
export const me = {
  id: '01a00000-0000-7000-8000-000000000001',
  name: 'Alex Morgan',
  handle: 'alex',
  avatarUrl: null,
};
const now = new Date();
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
export let comments: Comment[] = [
  {
    id: 'comment-one',
    taskId: base.id,
    userId: me.id,
    content:
      'The **Android checklist** is ready.\n\nPlease verify the reminder before release.',
    source: 'user',
    authorKind: 'human',
    authorName: me.name,
    authorHandle: me.handle,
    authorAvatarUrl: null,
    createdAt: now,
    updatedAt: now,
  },
  {
    id: 'comment-two',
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
    id: 'comment-codex',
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
    id: 'comment-legacy-agent',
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
  else if (url.pathname === '/api/projects') result = projects;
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
  } else if (url.pathname.endsWith('/restore')) {
    const id = url.pathname.split('/')[3];
    const current = tasks.find((task) => task.id === id);
    if (!current) throw new Error('404: Task not found');
    const restored = tasks.filter((task) => task.deletionBatchId === current.deletionBatchId && task.deletedAt);
    restored.forEach((task) => { task.deletedAt = null; task.deletionBatchId = null; });
    result = { task: current, tasks: restored.length ? restored : [current], restoredIds: restored.map((task) => task.id) };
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
      const patch = url.pathname.endsWith('/complete')
        ? { status: current.status === 'completed' ? 'pending' : 'completed' }
        : body;
      if (patch.projectId !== undefined && patch.projectId !== current.projectId)
        patch.taskNumber = patch.projectId ? 60 : null;
      Object.assign(current, patch);
      result = current;
    }
  } else throw new Error(`Unhandled preview request: ${method} ${path}`);
  return result === undefined ? (undefined as T) : JSON.parse(JSON.stringify(result));
}
