import { apiClient as taskApi, tasks, me } from '../android-task-preview/api';
import type { Comment, Notification } from '@lucidity/shared';
export { tasks, me };
me.name = 'Himanshu';
me.handle = 'himanshu';
tasks[0].title = 'Check site measurements';
export const actor = {
  id: '01900000-0000-7000-8000-0000000000a1',
  name: 'Ankit',
  handle: 'ankit',
  avatarUrl: null,
};
export const commentId = '01900000-0000-7000-8000-000000000112';
export const thread = Array.from(
  { length: 35 },
  (_, index): Comment => ({
    id: `01900000-0000-7000-8000-${(100 + index).toString().padStart(12, '0')}`,
    taskId: tasks[0].id,
    userId: actor.id,
    source: 'user',
    authorKind: 'human',
    authorName: actor.name,
    authorHandle: actor.handle,
    authorAvatarUrl: null,
    content:
      index === 12
        ? '@himanshu can you check the measurements before tomorrow’s site visit?\n\nThe north wall needs **another measurement** before we place the order.'
        : `Site discussion ${index + 1}. We checked the drawing and recorded the measurements for the team.`,
    mentions: index === 12 ? [{ userId: me.id, handle: me.handle }] : [],
    createdAt: new Date(2026, 9, 24, 9, index),
    updatedAt: new Date(2026, 9, 24, 9, index),
  }),
);
let mode: 'normal' | 'older' | 'missing' | 'offline' = 'normal';
export const writes: { path: string; body: any }[] = [];
export const setMode = (next: typeof mode) => {
  mode = next;
};
export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export const notifications: Notification[] = [
  {
    id: '01900000-0000-7000-8000-000000000099',
    userId: me.id,
    actorId: actor.id,
    actor,
    kind: 'mentioned',
    summary:
      'Ankit mentioned you in APP-42: @himanshu can you check the measurements?',
    targetType: 'task',
    targetId: tasks[0].id,
    commentId,
    readAt: null,
    createdAt: new Date(),
  },
];
export async function apiClient<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const url = new URL(path, 'https://preview.invalid');
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (options?.method && options.method !== 'GET') {
    writes.push({ path, body });
    console.log('MENTION_PREVIEW_WRITE', JSON.stringify({ path, body }));
  }
  if (url.pathname.includes('/comment-mentions'))
    return [
      { userId: me.id, handle: me.handle, name: me.name, avatarUrl: null },
    ].filter((person) =>
      person.handle.includes(url.searchParams.get('q') ?? ''),
    ) as T;
  if (url.pathname.includes('/comments')) {
    if (options?.method === 'POST') {
      const comment: Comment = {
        ...thread[0],
        id: body.id,
        content: body.content,
        userId: me.id,
        authorName: me.name,
        authorHandle: me.handle,
        createdAt: new Date(),
        updatedAt: new Date(),
      };
      if (!thread.some((item) => item.id === body.id)) thread.push(comment);
      return comment as T;
    }
    if (mode === 'offline') throw new Error('Preview offline');
    if (!url.pathname.endsWith('/comments')) {
      if (mode === 'missing') throw new ApiError('Comment not found', 404);
      return thread.find((comment) => url.pathname.endsWith(comment.id)) as T;
    }
    return (mode === 'older' ? thread.slice(-5) : thread) as T;
  }
  if (url.pathname === '/api/notifications/read') {
    for (const item of notifications)
      if (body.commentId === item.commentId || body.ids?.includes(item.id))
        item.readAt = body.read === false ? null : new Date();
    return { unread: notifications.filter((item) => !item.readAt).length } as T;
  }
  if (url.pathname === '/api/notifications/unread')
    return { unread: notifications.filter((item) => !item.readAt).length } as T;
  if (url.pathname === '/api/notifications')
    return notifications.map((item) => ({ ...item })) as T;
  return taskApi(path, options);
}
