import { apiClient, apiFetch } from './client';
import type { JournalDaySummary, JournalDayWithSegments, JournalSegment } from '@lucidity/shared';
import { classifyUploadStatus, type PendingSegment, type UploadOutcome } from '@/lib/journalQueue';

/**
 * The journal wire. Reads go through `apiClient` like everything else; the append does
 * not, because the upload queue decides what to do with a failure from its status code
 * and `apiClient` throws that away.
 */
export const journalApi = {
  /** The timeline — day summaries, newest first. `before` is a `YYYY-MM-DD` cursor. */
  days: (opts: { before?: string; limit?: number } = {}) => {
    const params = new URLSearchParams();
    if (opts.before) params.set('before', opts.before);
    if (opts.limit) params.set('limit', String(opts.limit));
    const qs = params.toString();
    return apiClient<JournalDaySummary[]>(`/api/journal/days${qs ? `?${qs}` : ''}`);
  },

  /** One day and everything said on it, oldest first. */
  day: (localDate: string) =>
    apiClient<JournalDayWithSegments>(`/api/journal/days/${encodeURIComponent(localDate)}`),

  delete: (segmentId: string) =>
    apiClient<{ ok: true }>(`/api/journal/segments/${encodeURIComponent(segmentId)}`, {
      method: 'DELETE',
    }),

  /**
   * Append one capture. The `id` is client-minted and the server's insert is idempotent on
   * it, so replaying an upload whose response was lost lands on the same row — which is
   * what makes the queue's retries safe to be as stubborn as they are.
   *
   * Returns the outcome rather than throwing: a network failure here is expected, not
   * exceptional, and the queue's job is to decide what it means.
   */
  async upload(segment: PendingSegment): Promise<UploadOutcome> {
    const { attempts: _attempts, ...payload } = segment;
    const res = await apiFetch('/api/journal/segments', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return classifyUploadStatus(res.status);
  },
};

export type { JournalDaySummary, JournalDayWithSegments, JournalSegment };
