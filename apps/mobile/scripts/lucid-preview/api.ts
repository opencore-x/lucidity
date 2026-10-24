import {
  apiClient as mentionsApi,
  tasks,
  me,
  actor,
} from '../mentions-preview/api';
import type {
  Comment,
  LucidInvocation,
  MessageWithAuthor,
} from '@lucidity/shared';
import type { RepositoryLearning } from '../../api/repositoryRouting';
export { ApiError } from '../mentions-preview/api';
export { tasks, me, actor };
const uid = (n: number) =>
  `01900000-0000-7000-8000-${String(n).padStart(12, '0')}`;
export const sourceId = uid(500),
  replyId = uid(600);
export const commentId = sourceId;
let run: LucidInvocation;
let comments: Comment[] = [],
  messages: MessageWithAuthor[] = [];
let collision = false;
let routing: any = null,
  routingConsent = false;
let learning: RepositoryLearning | null = null;
export const writes: { path: string; body: unknown }[] = [];

export function scenario(
  status: LucidInvocation['status'],
  kind: 'comment' | 'message',
  other = false,
  older = false,
) {
  collision = false;
  routing = null;
  learning = null;
  const author = other ? actor : me;
  run = {
    id: uid(700),
    source:
      kind === 'comment'
        ? { kind, taskId: tasks[0].id, commentId: sourceId }
        : { kind, conversationId: 'thread', messageId: sourceId },
    invokerId: author.id,
    replyId,
    status,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    detail:
      status === 'queued'
        ? 'Waiting for your computer. Lucid will start when it connects.'
        : status === 'running'
          ? 'Lucid is working on this request.'
          : status === 'completed'
            ? 'Lucid replied below.'
            : status === 'stopped'
              ? 'Stopped. Lucid will not publish a reply.'
              : status === 'invalidated'
                ? 'The source or permission changed. Send a new request if you still need help.'
                : 'Lucid could not finish this run. Send a new request to try again.',
  };
  comments = [
    {
      id: sourceId,
      taskId: tasks[0].id,
      userId: author.id,
      authorKind: 'human',
      source: 'user',
      content:
        '@lucid summarize the measurements we still need before placing the order.',
      authorName: author.name,
      authorHandle: author.handle,
      createdAt: new Date(),
      updatedAt: new Date(),
      lucidInvocation: run,
    },
  ];
  messages = [
    {
      id: sourceId,
      conversationId: 'thread',
      senderUserId: author.id,
      senderKind: 'human',
      content: comments[0].content,
      authorName: author.name,
      authorHandle: author.handle,
      authorAvatarUrl: null,
      createdAt: new Date(),
      lucidInvocation: run,
    },
  ];
  if (status === 'completed') {
    const content =
      'Before placing the order, measure the north wall again and confirm the opening width. Record both measurements in this thread so everyone can check them.';
    comments.push({
      ...comments[0],
      id: replyId,
      content,
      authorKind: 'agent',
      source: 'claude',
      agentClient: 'Lucid',
    });
    messages.push({
      ...messages[0],
      id: replyId,
      content,
      senderKind: 'agent',
    });
  }
  if (older) {
    messages.splice(
      1,
      0,
      ...Array.from({ length: 55 }, (_, i) => ({
        ...messages[0],
        id: uid(501 + i),
        content: `Later site discussion ${i + 1}.`,
        lucidInvocation: undefined,
      })),
    );
  }
}
scenario('queued', 'comment');
export const collide = () => {
  collision = true;
};

export function routingScenario() {
  scenario('running', 'message');
  routingConsent = false;
  learning = { scopes: ['conversation:thread'], associations: [] };
  run.routingState = 'needs_consent';
  run.detail = 'Allow repository routing or choose a repository to continue.';
  routing = {
    computerId: uid(800),
    revision: 0,
    state: 'needs_consent',
    candidates: [
      { id: 'app', name: 'Synthetic app', metadataRevision: '1' },
      {
        id: 'app-docs',
        name: 'Synthetic documentation',
        metadataRevision: '1',
      },
    ],
    runs: [],
  };
}
export async function apiClient<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const url = new URL(path, 'https://preview.invalid');
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (options?.method && options.method !== 'GET') writes.push({ path, body });
  if (url.pathname === '/api/repository-routing/consent') {
    if (options?.method === 'POST') routingConsent = body.granted;
    return { granted: routingConsent } as T;
  }
  if (url.pathname.startsWith('/api/repository-routing/')) {
    if (url.pathname.endsWith('/association')) {
      if (
        routing.revision !== body.revision ||
        !learning?.scopes.includes(body.scope)
      )
        throw new Error('stale');
      learning.associations = learning.associations.filter(
        (item) => item.scope !== body.scope || item.kind !== body.kind,
      );
      if (!body.remove)
        learning.associations.push({
          scope: body.scope,
          kind: body.kind,
          repositoryId: body.repositoryId,
        });
    }
    if (url.pathname.endsWith('/change')) {
      if (routing.revision !== body.revision) throw new Error('stale');
      const repo =
        routing.candidates.find((repo: any) => repo.id === body.repositoryId) ??
        routing.candidates[0];
      if (routing.runs.length) routing.runs.at(-1).state = 'corrected';
      routing.revision++;
      routing.state = 'code';
      run.routingState = 'code';
      routing.runs.push({
        repositoryId: repo.id,
        repositoryName: repo.name,
        state: 'working',
        workerId: uid(900 + routing.revision),
        runId: uid(950 + routing.revision),
      });
      if (body.repositoryId && learning)
        learning.associations = [
          ...learning.associations.filter((item) => item.kind !== 'learned'),
          {
            scope: 'conversation:thread',
            kind: 'learned',
            repositoryId: repo.id,
          },
        ];
      run.detail = 'Lucid is working in Code. Open the worktree for progress.';
    }
    return JSON.parse(
      JSON.stringify({ invocation: run, routing, learning }),
    ) as T;
  }
  if (url.pathname === '/api/lucid/identity')
    return { available: !collision } as T;
  if (url.pathname.startsWith('/api/lucid/invocations/')) {
    run.status = 'stopped';
    if (routing?.runs.length) routing.runs.at(-1).state = 'stopped';
    run.detail = 'Stopped. Lucid will not publish a reply.';
    return { invocation: { ...run } } as T;
  }
  if (url.pathname.includes('/comment-mentions'))
    return (
      collision
        ? [
            {
              userId: actor.id,
              name: 'Lucid Person',
              handle: 'lucid',
              avatarUrl: null,
            },
          ]
        : [{ kind: 'lucid', name: 'Lucid', handle: 'lucid' }]
    ) as T;
  if (url.pathname.includes('/comments')) {
    if (options?.method === 'POST') {
      scenario('queued', 'comment');
      comments[0] = { ...comments[0], id: body.id, content: body.content, replyToId: body.replyToId };
      run.source = { kind: 'comment', taskId: tasks[0].id, commentId: body.id };
      return comments[0] as T;
    }
    return (
      url.pathname.endsWith('/comments')
        ? comments.map((row) => ({ ...row, lucidInvocation: { ...run } }))
        : {
            ...comments.find((row) => url.pathname.endsWith(row.id)),
            lucidInvocation: { ...run },
          }
    ) as T;
  }
  if (url.pathname === '/api/conversations')
    return [
      {
        id: 'thread',
        createdAt: new Date(),
        otherUser: actor,
        lastMessage: null,
        unreadCount: 0,
      },
    ] as T;
  if (url.pathname.endsWith('/messages')) {
    if (options?.method === 'POST') {
      scenario('queued', 'message');
      messages[0] = { ...messages[0], id: body.id, content: body.content, replyToId: body.replyToId };
      run.source = {
        kind: 'message',
        conversationId: 'thread',
        messageId: body.id,
      };
      return { ...messages[0] } as T;
    }
    const at = url.searchParams.get('at');
    return (
      at ? messages.filter((row) => row.id === at) : messages.slice(-50)
    ).map((row) => ({
      ...row,
      ...(row.lucidInvocation ? { lucidInvocation: { ...run } } : {}),
    })) as T;
  }
  if (url.pathname.endsWith('/read')) return { read: 1 } as T;
  if (url.pathname.endsWith('/typing')) return { notified: 0 } as T;
  return mentionsApi(path, options);
}
