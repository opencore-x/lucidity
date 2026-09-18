import * as React from 'react';
import { Alert, AppState } from 'react-native';
import { useQuery, useInfiniteQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { uuidv7 } from 'uuidv7';
import { journalApi } from '@/api/journal';
import { useJournalStorage } from './useJournalStorage';
import {
  saveRecovery,
  recoveryCaptures,
  removeRecovery,
  type RecoveryCapture,
} from '@/lib/journal/recovery';
import { localDateOf, currentTimeZone } from '@/lib/localDate';
import {
  JournalVaultError,
  type JournalVault,
  type JournalDaySummary,
  type JournalDayWithSegments,
  type JournalSource,
} from '@lucidity/shared';
function readableBackend(storage: ReturnType<typeof useJournalStorage>) {
  if (storage.data?.status.mode === 'server') return journalApi;
  if (storage.ready && storage.data?.vault) return storage.data.vault;
  throw new Error('Your private Journal vault is unavailable. Reconnect it to read these entries.');
}

const daysKey = ['journal', 'days'] as const;
const dayKey = (date: string) => ['journal', 'days', date] as const;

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
  const storage = useJournalStorage();
  const readable = !!storage.data && (storage.data.status.mode === 'server' || storage.ready);
  const query = useInfiniteQuery({
    queryKey: [...daysKey, storage.identity, storage.data?.status.mode],
    enabled: !!storage.data && (storage.data.status.mode === 'server' || storage.ready),
    networkMode: 'always',
    queryFn: ({ pageParam }: { pageParam?: string }) =>
      readableBackend(storage).days({
        limit: DAYS_PAGE_SIZE,
        ...(pageParam ? { before: pageParam } : {}),
      }),
    initialPageParam: undefined as string | undefined,
    // A short page means the end. Asking for one more to be sure would cost a round trip on
    // every user who has journalled a round number of days.
    getNextPageParam: (last: JournalDaySummary[]) =>
      last.length < DAYS_PAGE_SIZE ? undefined : last[last.length - 1]?.localDate,
    staleTime: 30_000,
  });

  // Callers want a list, not a page structure — the pagination is this hook's business.
  const days = React.useMemo(
    () => (readable && !query.isError ? (query.data?.pages.flat() ?? []) : []),
    [query.data, query.isError, readable]
  );

  return { ...query, days };
}

export function useJournalDay(localDate: string | null) {
  const storage = useJournalStorage();
  const readable = !!storage.data && (storage.data.status.mode === 'server' || storage.ready);
  const query = useQuery({
    queryKey: [...dayKey(localDate ?? ''), storage.identity, storage.data?.status.mode],
    networkMode: 'always',
    queryFn: () => readableBackend(storage).day(localDate!),
    enabled:
      !!localDate && !!storage.data && (storage.data.status.mode === 'server' || storage.ready),
  });
  return { ...query, data: readable && !query.isError ? query.data : undefined };
}

export function useDeleteSegment(localDate: string) {
  const queryClient = useQueryClient();
  const storage = useJournalStorage();
  return useMutation({
    networkMode: 'always',
    mutationFn: async (segmentId: string) => {
      if (!storage.ready || !storage.data?.vault)
        throw new Error('Move Journal to iCloud before changing entries.');
      return storage.data.vault.delete(segmentId);
    },
    onError: (error) => Alert.alert('Capture not deleted', error.message),
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['journal'] });
      void queryClient.invalidateQueries({ queryKey: ['proposals'] });
    },
  });
}

export function useCorrectSegment(localDate: string) {
  const queryClient = useQueryClient();
  const storage = useJournalStorage();
  return useMutation({
    networkMode: 'always',
    mutationFn: async ({
      segmentId,
      text,
      revisions,
    }: {
      segmentId: string;
      text: string | null;
      revisions?: string[];
    }) => {
      if (!storage.ready || !storage.data?.vault || !revisions)
        throw new Error('Open the migrated Journal capture before changing it.');
      return storage.data.vault.correct(segmentId, text, revisions);
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: ['journal'] });
      void queryClient.invalidateQueries({ queryKey: ['proposals'] });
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

/** No hosted upload path. A durable recovery file precedes the coordinated vault write. */
export function useJournalCapture() {
  const queryClient = useQueryClient();
  const storage = useJournalStorage();
  const [pending, setPending] = React.useState(0);
  const [failed, setFailed] = React.useState<
    { capture: RecoveryCapture; destination: JournalVault | null; message: string }[]
  >([]);
  const destination = React.useRef<JournalVault | null>(null);
  const pinDestination = () => {
    destination.current = storage.ready ? (storage.data?.vault ?? null) : null;
  };
  const [error, setError] = React.useState('');
  const busy = React.useRef(false);
  const again = React.useRef(false);
  const flush = React.useCallback(async (): Promise<void> => {
    const vault = storage.ready ? storage.data?.vault : null;
    if (!vault) return;
    if (busy.current) {
      again.current = true;
      return;
    }
    let succeeded = false;
    busy.current = true;
    try {
      const captures = await recoveryCaptures(vault.owner, vault.storageScope);
      setPending(captures.length);
      for (const capture of captures) {
        try {
          await vault.capture(capture);
        } catch (error) {
          if (!(error instanceof JournalVaultError && error.code === 'deleted')) throw error;
        }
        await removeRecovery(vault.owner, vault.storageScope, capture.id);
        setPending((count) => Math.max(0, count - 1));
      }
      setError('');
      succeeded = true;
      void queryClient.invalidateQueries({ queryKey: ['journal'] });
    } catch (error) {
      setError(
        error instanceof Error ? error.message : 'Your saved captures are waiting for the vault.'
      );
    } finally {
      busy.current = false;
      const rerun = again.current;
      again.current = false;
      if (rerun && succeeded) void flush();
    }
  }, [storage.ready, storage.data?.vault, queryClient]);
  const persist = React.useCallback(
    async (input: RecoveryCapture, vault: JournalVault | null) => {
      try {
        if (!vault)
          throw new Error('The capture destination is unavailable. Keep these words open.');
        await saveRecovery(vault.owner, vault.storageScope, input);
        setFailed((items) => items.filter((item) => item.capture.id !== input.id));
        setPending((count) => count + 1);
        void flush();
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message
            : 'The capture could not be saved. Keep these words open and retry.';
        setFailed((items) => [
          ...items.filter((item) => item.capture.id !== input.id),
          { capture: input, destination: vault, message },
        ]);
      }
    },
    [flush]
  );
  const capture = React.useCallback(
    async (input: CaptureInput) => {
      const at = input.capturedAt ?? new Date();
      await persist(
        {
          id: uuidv7(),
          localDate: localDateOf(at),
          timeZone: currentTimeZone(),
          capturedAt: at.toISOString(),
          transcript: input.transcript,
          durationMs: input.durationMs,
          source: input.source ?? 'voice',
          engine: input.engine,
        },
        destination.current ?? storage.data?.vault ?? null
      );
    },
    [persist, storage.data?.vault]
  );
  React.useEffect(() => {
    void flush();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void flush();
    });
    return () => subscription.remove();
  }, [flush]);
  return {
    capture,
    flush,
    pending,
    failed,
    retry: (item: (typeof failed)[number]) => persist(item.capture, item.destination),
    pinDestination,
    error,
    ready: storage.ready,
  };
}

export type { JournalDaySummary, JournalDayWithSegments };
