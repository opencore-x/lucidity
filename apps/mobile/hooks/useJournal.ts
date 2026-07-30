import * as React from 'react';
import { AppState } from 'react-native';
import {
  useQuery,
  useInfiniteQuery,
  useMutation,
  useQueryClient,
} from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { journalApi } from '@/api/journal';
import { JournalQueue } from '@/lib/journalQueue';
import { fileJournalQueueStore } from '@/lib/journalQueueStore';
import { localDateOf, currentTimeZone } from '@/lib/localDate';
import type { JournalDaySummary, JournalDayWithSegments, JournalSource } from '@lucidity/shared';

const daysKey = ['journal', 'days'] as const;
const dayKey = (date: string) => ['journal', 'days', date] as const;

/**
 * One queue for the whole app, at module scope.
 *
 * It has to outlive any screen: a capture spoken on the journal screen must keep trying
 * after you navigate away, and hydration must happen once rather than per mount. Same
 * reasoning as the STT engines being cached singletons.
 */
const queue = new JournalQueue({
  store: fileJournalQueueStore,
  upload: journalApi.upload,
});

let hydration: Promise<void> | null = null;
const ensureHydrated = () => (hydration ??= queue.hydrate());

/** Days per request. Comfortably more than a screenful, so the first page never looks short. */
const DAYS_PAGE_SIZE = 30;

/**
 * The timeline, a page at a time.
 *
 * It was a plain query taking the server's default and never asking for more, which is
 * invisible until someone has journalled for a month and their earliest days quietly stop
 * existing. The cursor is the oldest `localDate` in hand, not an offset — days are inserted
 * only at the top, but an offset would still slide if a day were deleted mid-scroll.
 */
export function useJournalDays() {
  const query = useInfiniteQuery({
    queryKey: daysKey,
    queryFn: ({ pageParam }: { pageParam?: string }) =>
      journalApi.days({ limit: DAYS_PAGE_SIZE, ...(pageParam ? { before: pageParam } : {}) }),
    initialPageParam: undefined as string | undefined,
    // A short page means the end. Asking for one more to be sure would cost a round trip on
    // every user who has journalled a round number of days.
    getNextPageParam: (last: JournalDaySummary[]) =>
      last.length < DAYS_PAGE_SIZE ? undefined : last[last.length - 1]?.localDate,
    staleTime: 30_000,
  });

  // Callers want a list, not a page structure — the pagination is this hook's business.
  const days = React.useMemo(
    () => query.data?.pages.flat() ?? [],
    [query.data],
  );

  return { ...query, days };
}

export function useJournalDay(localDate: string | null) {
  return useQuery({
    queryKey: dayKey(localDate ?? ''),
    queryFn: () => journalApi.day(localDate!),
    enabled: !!localDate,
  });
}

export function useDeleteSegment(localDate: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (segmentId: string) => journalApi.delete(segmentId),
    onMutate: async (segmentId) => {
      await queryClient.cancelQueries({ queryKey: dayKey(localDate) });
      const previous = queryClient.getQueryData<JournalDayWithSegments>(dayKey(localDate));
      queryClient.setQueryData<JournalDayWithSegments>(dayKey(localDate), (old) =>
        old ? { ...old, segments: old.segments.filter((s) => s.id !== segmentId) } : old,
      );
      return { previous };
    },
    onError: (_err, _id, context) => {
      if (context?.previous) queryClient.setQueryData(dayKey(localDate), context.previous);
    },
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dayKey(localDate) });
      // The day may have been the last capture, in which case it's gone from the timeline.
      queryClient.invalidateQueries({ queryKey: daysKey });
    },
  });
}

/**
 * Correcting what Whisper heard.
 *
 * No optimistic update, deliberately. The server also drops the observations read from the
 * old text — their offsets point at spans that have moved — and guessing that consequence on
 * the client would mean rendering a segment whose quotes are already wrong. One round trip
 * is cheap next to showing someone evidence that no longer matches the words.
 */
export function useCorrectSegment(localDate: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({ segmentId, text }: { segmentId: string; text: string | null }) =>
      journalApi.correct(segmentId, text),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: dayKey(localDate) });
      // The timeline's preview is built from the first capture's words, so a correction to
      // it changes the list too.
      queryClient.invalidateQueries({ queryKey: daysKey });
    },
  });
}

export interface CaptureInput {
  transcript: string;
  durationMs?: number;
  source?: JournalSource;
  engine?: string;
  /** Overridable so a test or a backfill can place a capture on a specific instant. */
  capturedAt?: Date;
}

/**
 * Taking a capture and getting it to the server.
 *
 * `capture()` resolves once the words are on disk, not once they're uploaded — that's the
 * point. Someone in a tunnel gets the same instant confirmation as someone on wifi, and
 * the queue deals with the difference.
 */
export function useJournalCapture() {
  const queryClient = useQueryClient();
  const [pending, setPending] = React.useState(0);

  const flush = React.useCallback(async () => {
    await ensureHydrated();
    const result = await queue.flush();
    setPending(queue.size);
    if (result.uploaded > 0) {
      queryClient.invalidateQueries({ queryKey: daysKey });
      queryClient.invalidateQueries({ queryKey: ['journal', 'days'] });
    }
    return result;
  }, [queryClient]);

  const capture = React.useCallback(
    async (input: CaptureInput) => {
      await ensureHydrated();
      const at = input.capturedAt ?? new Date();
      await queue.enqueue({
        id: uuidv7(),
        // The phone's calendar date, never the UTC one — see lib/localDate.
        localDate: localDateOf(at),
        timeZone: currentTimeZone(),
        capturedAt: at.toISOString(),
        transcript: input.transcript,
        durationMs: input.durationMs,
        source: input.source ?? 'voice',
        engine: input.engine,
      });
      setPending(queue.size);
      // Fire and forget: the words are already safe, so an upload failure here is not the
      // caller's problem and must never block the UI going back to "ready to listen".
      void flush();
    },
    [flush],
  );

  React.useEffect(() => {
    void flush();
    // Coming back to the foreground is the moment signal is most likely to have returned —
    // the tunnel ended, the plane landed, the phone found wifi.
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flush();
    });
    return () => sub.remove();
  }, [flush]);

  return { capture, flush, pending };
}

export type { JournalDaySummary, JournalDayWithSegments };
