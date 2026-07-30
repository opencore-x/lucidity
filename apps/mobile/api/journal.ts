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

  /**
   * One day and everything said on it, oldest first. `null` means nothing was journalled
   * that day.
   *
   * The server's 404 is correct REST — there is no such day row — but it is not an error
   * from here. Letting it throw made every fresh morning render "couldn't load your
   * journal" (and retry three times first), which is precisely the `data ?? []` mistake in
   * reverse: an empty state dressed up as a failure.
   */
  async day(localDate: string): Promise<JournalDayWithSegments | null> {
    const res = await apiFetch(`/api/journal/days/${encodeURIComponent(localDate)}`);
    if (res.status === 404) return null;
    if (!res.ok) throw new Error(`Could not load ${localDate}: ${res.status}`);
    return res.json() as Promise<JournalDayWithSegments>;
  },

  /**
   * Fix what Whisper misheard. `null` clears the correction and falls back to the raw words.
   *
   * The server writes a separate field and never touches the transcript, and it drops the
   * observations that were read from the old text — their character offsets would otherwise
   * point at spans that have moved.
   */
  correct: (segmentId: string, correctedTranscript: string | null) =>
    apiClient<JournalSegment>(`/api/journal/segments/${encodeURIComponent(segmentId)}`, {
      method: 'PATCH',
      body: JSON.stringify({ correctedTranscript }),
    }),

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
