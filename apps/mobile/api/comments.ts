import { deviceTimeZone } from '@/lib/recurrenceDisplay';
import { apiClient } from './client';
import { hasLucidMention, type Comment, type CommentMentionCandidate, type LucidMentionCandidate } from '@lucidity/shared';

export const commentsApi = {
  list: (taskId: string) =>
    apiClient<Comment[]>(`/api/tasks/${taskId}/comments`),

  get: (taskId: string, commentId: string) =>
    apiClient<Comment>(`/api/tasks/${taskId}/comments/${commentId}`),

  mentionCandidates: (taskId: string, query: string) =>
    apiClient<(CommentMentionCandidate | LucidMentionCandidate)[]>(`/api/tasks/${taskId}/comment-mentions?q=${encodeURIComponent(query)}`),

  create: (taskId: string, content: string, id?: string, replyToId?: string, invokeLucid = hasLucidMention(content)) =>
    apiClient<Comment>(`/api/tasks/${taskId}/comments`, {
      method: 'POST',
      body: JSON.stringify({ content, id, replyToId, invocationTimeZone: deviceTimeZone(), invokeLucid }),
    }),

  update: (taskId: string, commentId: string, content: string) =>
    apiClient<Comment>(`/api/tasks/${taskId}/comments/${commentId}`, {
      method: 'PATCH',
      body: JSON.stringify({ content }),
    }),

  delete: (taskId: string, commentId: string) =>
    apiClient<void>(`/api/tasks/${taskId}/comments/${commentId}`, {
      method: 'DELETE',
    }),
};
