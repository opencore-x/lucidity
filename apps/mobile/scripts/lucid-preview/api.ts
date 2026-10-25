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
import type { FollowupDetails } from '../../api/followups';
import { ApiError } from '../mentions-preview/api';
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
let privateResponse: string | null = null;
let failShare = false;
let collision = false;
let followup: FollowupDetails | null = null;
let failFollowupSave = false;
export const failNextFollowupSave = () => {
  failFollowupSave = true;
};
let routing: any = null,
  routingConsent = false;
let learning: RepositoryLearning | null = null;
const defaultTask = { ...tasks[0] };
export const writes: { path: string; body: unknown }[] = [];

export function privateReplyScenario(kind: 'message' | 'comment', failure = false) {
  scenario('completed', kind);
  comments = comments.slice(0, 1);
  messages = messages.slice(0, 1);
  privateResponse = 'The checklist is ready. Private note: keep the budget discussion between us.';
  run.hasPrivateReply = true;
  run.sharedReplyId = null;
  run.detail = 'Your private reply is ready.';
  failShare = failure;
}

export function activityScenario(status: 'queued' | 'completed') {
  scenario(status, 'comment');
  Object.assign(tasks[0], { title: 'Let Lucid create reminders and follow-ups from messages',
    description: null, status: 'pending', dueDate: null, reminderAt: null, recurringFrequency: null });
  comments[0].content = '@lucid what’s the status?';
  if (comments[1]) comments[1].content = 'The reminder editor is ready. Next, deploy the API and verify a reminder on your phone.';
}

export function scenario(
  status: LucidInvocation['status'],
  kind: 'comment' | 'message',
  other = false,
  older = false,
) {
  Object.assign(tasks[0], defaultTask);
  privateResponse = null;
  failShare = false;
  collision = false;
  followup = null;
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
export function followupScenario(unavailable = false) {
  scenario('queued', 'message');
  const conversationId = uid(1000);
  run.hasFollowup = true;
  run.status = 'completed';
  run.source = { kind: 'message', conversationId, messageId: sourceId };
  run.detail =
    'Private follow-up controls are available to the person who asked.';
  messages[0] = {
    ...messages[0],
    conversationId,
    content: '@lucid if Ankit has not replied tomorrow afternoon, remind me',
  };
  const target = {
    ...messages[0],
    id: uid(499),
    senderUserId: actor.id,
    authorName: actor.name,
    authorHandle: actor.handle,
    lucidInvocation: undefined,
    content: 'Confirm the north wall measurement before ordering.',
  };
  messages.unshift(target);
  followup = {
    followup: {
      id: run.id,
      invokerId: me.id,
      revision: 0,
      state: unavailable ? 'unavailable' : 'needs_details',
      kind: 'reminder',
      source: unavailable
        ? null
        : { kind: 'message', conversationId, messageId: target.id },
      text: unavailable ? null : 'Check the north wall measurement',
      condition: null,
      scheduledAt: '2099-10-15T09:00:00.000Z',
      timeZone: 'Asia/Kolkata',
      detail: unavailable
        ? 'The source changed or is no longer available.'
        : 'Choose an exact time and condition to finish this private reminder.',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    },
    references: unavailable
      ? []
      : [target, messages[1]].map((item) => ({
          source: { kind: 'message', conversationId, messageId: item.id },
          userId: item.senderUserId,
          name: item.authorName,
          handle: item.authorHandle,
          content: item.content,
        })),
    deliveryEnabled: true,
  };
  return conversationId;
}
export async function apiClient<T>(
  path: string,
  options?: RequestInit,
): Promise<T> {
  const url = new URL(path, 'https://preview.invalid');
  const body = options?.body ? JSON.parse(String(options.body)) : {};
  if (options?.method && options.method !== 'GET') writes.push({ path, body });
  if (url.pathname.startsWith('/api/lucid/followups')) {
    if (options?.method === 'PUT' || options?.method === 'POST') {
      if (failFollowupSave) {
        failFollowupSave = false;
        throw new Error('Synthetic offline');
      }
      if (!followup || body.revision !== followup.followup.revision)
        throw new ApiError('Refresh before saving.', 409);
      followup.followup = {
        ...followup.followup,
        revision: body.revision + 1,
        state:
          body.action === 'cancel'
            ? 'cancelled'
            : body.action === 'resolve'
              ? 'resolved'
              : 'scheduled',
        detail:
          body.action === 'cancel'
            ? 'Cancelled by you.'
            : body.action === 'resolve'
              ? 'Marked resolved by you.'
              : 'Scheduled privately. Only you receive this reminder.',
        ...(options.method === 'PUT'
          ? {
              text: body.text,
              kind: body.kind,
              source: body.source,
              condition: body.condition,
              timeZone: body.timeZone,
            }
          : {}),
      };
    }
    return JSON.parse(
      JSON.stringify(
        url.pathname === '/api/lucid/followups'
          ? [followup?.followup]
          : followup,
      ),
    ) as T;
  }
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
    if (!options?.method || options.method === 'GET') return { invocation: { ...run }, response: privateResponse } as T;
    if (body.action === 'share') {
      if (failShare) { failShare = false; throw new Error('Synthetic failed share'); }
      if (!run.sharedReplyId) {
        run.sharedReplyId = replyId;
        if (run.source.kind === 'comment') comments.push({ ...comments[0], id: replyId, content: body.content, authorKind: 'agent', source: 'claude', agentClient: 'Lucid' });
        else messages.push({ ...messages[0], id: replyId, content: body.content, senderKind: 'agent' });
      }
      return { invocation: { ...run } } as T;
    }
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
      comments[0] = {
        ...comments[0],
        id: body.id,
        content: body.content,
        replyToId: body.replyToId,
      };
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
        id:
          run.source.kind === 'message' ? run.source.conversationId : 'thread',
        createdAt: new Date(),
        otherUser: actor,
        lastMessage: null,
        unreadCount: 0,
      },
    ] as T;
  if (url.pathname.endsWith('/messages')) {
    if (options?.method === 'POST') {
      scenario('queued', 'message');
      messages[0] = {
        ...messages[0],
        id: body.id,
        content: body.content,
        replyToId: body.replyToId,
      };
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
