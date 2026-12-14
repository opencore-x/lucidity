import { ChatReceiptSchema, HumanConversationSummarySchema, type CreateGroupChatSchema as GroupCreateShape } from '@lucidity/shared';
import { z } from 'zod';
import { deviceTimeZone } from '@/lib/recurrenceDisplay';
import { ApiError, apiClient } from './client';
import { lucidApi } from './lucid';
import { hasLucidMention } from '@lucidity/shared';
import type {
  PublicUser,
  PublicProfile,
  SharedProject,
  UpdateProfile,
  ConnectionWithUser,
  MessageWithAuthor,
} from '@lucidity/shared';

/** What the availability endpoint answers. `handle` is the canonical form the server
 *  judged, so the picker can show what the user would actually get; `reason` is only
 *  present when the handle is malformed or reserved. */
export interface HandleAvailability {
  available: boolean;
  handle?: string;
  reason?: string;
}

/** A send reports which recipients had no live socket. Push notifications will
 *  consume this; until then it's useful for knowing whether a message landed live. */
export interface SentMessage extends MessageWithAuthor {
  undelivered?: string[];
}

/** The signed-in user as the API sees them. Distinct from Clerk's user: `id` here is
 *  the Lucidity id that message/connection rows reference, and Clerk's id is not
 *  interchangeable with it. */
export interface Me {
  id: string;
  email: string;
  name: string;
  handle: string | null;
  avatarUrl: string | null;
  bio: string | null;
}

export const meApi = {
  get: () => apiClient<Me>('/api/users/me'),

  /** Name and bio only. A handle change goes through `handlesApi.claim` — it can fail
   *  with 409 in a way neither of these can, so they don't share an endpoint. */
  update: (patch: UpdateProfile) =>
    apiClient<Me>('/api/users/me', {
      method: 'PATCH',
      body: JSON.stringify(patch),
    }),
};

export const handlesApi = {
  available: (handle: string) =>
    apiClient<HandleAvailability>(
      `/api/users/handle-available?handle=${encodeURIComponent(handle)}`,
    ),

  claim: (handle: string) =>
    apiClient<{ id: string; handle: string | null }>('/api/users/me/handle', {
      method: 'PATCH',
      body: JSON.stringify({ handle }),
    }),

  byHandle: (handle: string) =>
    apiClient<PublicProfile>(`/api/users/by-handle/${encodeURIComponent(handle)}`),

  /** Projects the caller and this person are both in. `access` is the CALLER's — see
   *  SharedProjectSchema for why it isn't theirs. */
  sharedProjects: (handle: string) =>
    apiClient<SharedProject[]>(
      `/api/users/by-handle/${encodeURIComponent(handle)}/shared-projects`,
    ),
};

export const connectionsApi = {
  /** Accepted connections only. */
  list: () => apiClient<ConnectionWithUser[]>('/api/connections'),

  /** Requests waiting on YOU — the actionable list, and what a badge counts. */
  pending: () => apiClient<ConnectionWithUser[]>('/api/connections/pending'),

  /** Requests you sent that haven't been answered. Status only, not actionable. */
  outgoing: () => apiClient<ConnectionWithUser[]>('/api/connections/outgoing'),

  request: (handle: string) =>
    apiClient<ConnectionWithUser>('/api/connections', {
      method: 'POST',
      body: JSON.stringify({ handle }),
    }),

  accept: (id: string) =>
    apiClient<ConnectionWithUser>(`/api/connections/${id}/accept`, {
      method: 'POST',
    }),

  decline: (id: string) =>
    apiClient<void>(`/api/connections/${id}/decline`, { method: 'POST' }),

  /** Removes an accepted connection, and doubles as "cancel my outgoing request". */
  remove: (id: string) =>
    apiClient<void>(`/api/connections/${id}`, { method: 'DELETE' }),
};

export const conversationsApi = {
  list: async () => z.array(HumanConversationSummarySchema).parse(await apiClient('/api/conversations?groups=true')),
  createGroup: (group: z.input<typeof GroupCreateShape>) =>
    apiClient<{ id: string }>('/api/conversations/groups', { method: 'POST', body: JSON.stringify(group) }),
  addMembers: (id: string, memberIds: string[]) =>
    apiClient<{ added: number }>(`/api/conversations/${id}/members`, { method: 'POST', body: JSON.stringify({ memberIds }) }),
  leaveGroup: (id: string) => apiClient<void>(`/api/conversations/${id}/members/me`, { method: 'DELETE' }),

  /** Find-or-create. Returns `existing` so a caller can tell whether it just made
   *  a thread, without having to compare against a previous list. */
  open: (handle: string) =>
    apiClient<{ id: string; otherUser: PublicUser; existing: boolean }>(
      '/api/conversations',
      { method: 'POST', body: JSON.stringify({ handle }) },
    ),

  /** Oldest-first within the page. `before` takes a message id (uuidv7, so it's also
   *  the sort key) to page backwards through history. */
  messages: (conversationId: string, before?: string) =>
    apiClient<MessageWithAuthor[]>(
      `/api/conversations/${conversationId}/messages${before ? `?before=${before}` : ''}`,
    ),

  message: async (conversationId: string, messageId: string) =>
    (await apiClient<MessageWithAuthor[]>(`/api/conversations/${conversationId}/messages?at=${encodeURIComponent(messageId)}`))[0] ?? null,

  /** `id` is a client-generated uuidv7 so the optimistic bubble keeps its identity
   *  and a retry after a lost response can't post the message twice. */
  send: async (conversationId: string, content: string, id?: string, replyToId?: string, group = false) => {
    let invokeLucid = false;
    if (!group && hasLucidMention(content)) {
      try {
        // Older servers accept the message but silently discard invokeLucid.
        invokeLucid = (await lucidApi.identity()).available;
      } catch (error) {
        if (error instanceof ApiError && error.status === 404)
          throw new Error('Lucid is not available in chat yet. Your message has not been sent. Try again later.');
        throw error;
      }
    }
    return apiClient<SentMessage>(`/api/conversations/${conversationId}/messages`, {
      method: 'POST',
      body: JSON.stringify({ id, content, replyToId, invocationTimeZone: deviceTimeZone(), invokeLucid }),
    });
  },

  markRead: (conversationId: string, messageIds: string[]) =>
    apiClient<{ read: number }>(`/api/conversations/${conversationId}/read-visible`, {
      method: 'POST',
      body: JSON.stringify({ messageIds }),
    }),

  receipts: async (conversationId: string) =>
    z.array(ChatReceiptSchema).parse(await apiClient(`/api/conversations/${conversationId}/receipts`)),

  /** Fire-and-forget: the server drops it if the other side isn't connected, and
   *  nothing is stored, so a failure here is never worth surfacing. */
  typing: (conversationId: string) =>
    apiClient<{ notified: number }>(
      `/api/conversations/${conversationId}/typing`,
      { method: 'POST' },
    ),
};
