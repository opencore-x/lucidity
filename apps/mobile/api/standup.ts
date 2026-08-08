import { apiClient } from './client';

export type StandupSummary = {
  id: string;
  title: string | null;
  organizationId: string | null;
  projects: { id: string; name: string }[];
  memberCount: number;
};

export type StandupMessage = {
  id: string;
  conversationId: string;
  senderUserId: string;
  senderKind: 'human' | 'agent';
  content: string;
  createdAt: string;
  authorName: string;
  authorHandle: string | null;
  authorAvatarUrl: string | null;
};

export type StandupThread = {
  id: string;
  title: string | null;
  organizationId: string | null;
  messages: StandupMessage[];
};

/** What you did, as facts. Lucid turns these into a sentence you edit and send. */
export type StandupDraft = {
  finished: { id: string; title: string; taskNumber: number | null }[];
  inProgress: { id: string; title: string; taskNumber: number | null }[];
  overdue: { id: string; title: string; taskNumber: number | null }[];
};

export const standupApi = {
  list: (organizationId: string) =>
    apiClient<StandupSummary[]>(`/api/standup?organizationId=${organizationId}`),

  get: (id: string) => apiClient<StandupThread>(`/api/standup/${id}`),

  create: (body: { organizationId: string; title: string; projectIds: string[] }) =>
    apiClient<StandupSummary>('/api/standup', {
      method: 'POST',
      body: JSON.stringify(body),
    }),

  post: (id: string, content: string) =>
    apiClient<StandupMessage>(`/api/standup/${id}/messages`, {
      method: 'POST',
      body: JSON.stringify({ content }),
    }),

  draft: (id: string) => apiClient<StandupDraft>(`/api/standup/${id}/draft`),

  sync: (id: string) =>
    apiClient<{ added: number; members: number }>(`/api/standup/${id}/sync`, {
      method: 'POST',
    }),
};
