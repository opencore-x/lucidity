import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { standupApi, type StandupDraft } from '@/api/standup';

const listKey = (orgId: string) => ['standups', orgId] as const;
const threadKey = (id: string) => ['standups', 'thread', id] as const;

export function useStandups(organizationId: string | undefined) {
  return useQuery({
    queryKey: listKey(organizationId ?? ''),
    queryFn: () => standupApi.list(organizationId!),
    enabled: !!organizationId,
  });
}

export function useStandup(id: string | undefined) {
  return useQuery({
    queryKey: threadKey(id ?? ''),
    queryFn: () => standupApi.get(id!),
    enabled: !!id,
    // A standup is a place people post to through the morning, and there's no
    // socket on this thread — a slow poll is the difference between reading a
    // conversation and reading a snapshot.
    refetchInterval: 30_000,
  });
}

export function useCreateStandup(organizationId: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: { title: string; projectIds: string[] }) =>
      standupApi.create({ organizationId: organizationId!, ...body }),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: listKey(organizationId ?? '') });
    },
  });
}

export function usePostStandup(id: string | undefined) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (content: string) => standupApi.post(id!, content),
    onSettled: () => {
      queryClient.invalidateQueries({ queryKey: threadKey(id ?? '') });
    },
  });
}

/**
 * The facts behind today's update. Fetched on demand rather than with the thread —
 * most visits are to read, and a draft nobody asked for is a query nobody needed.
 */
export function useStandupDraft(id: string | undefined) {
  return useQuery({
    queryKey: ['standups', 'draft', id ?? ''],
    queryFn: () => standupApi.draft(id!),
    enabled: false,
  });
}

/**
 * Turn the facts into a first sentence.
 *
 * Local and boring on purpose. Lucid can rewrite it properly once the voice path
 * lands, but a draft that needs a round trip to the Mac is one that isn't there
 * when the person is standing on a factory floor at 9am — and the thing being
 * drafted is two lines of plain English, not prose worth waiting for.
 */
export function draftToText(draft: StandupDraft): string {
  const name = (t: { title: string; taskNumber: number | null }) => t.title;
  const parts: string[] = [];
  if (draft.finished.length > 0) {
    parts.push(`Yesterday: ${draft.finished.map(name).join(', ')}.`);
  }
  if (draft.inProgress.length > 0) {
    parts.push(`Today: ${draft.inProgress.map(name).join(', ')}.`);
  }
  if (draft.overdue.length > 0) {
    parts.push(`Behind on: ${draft.overdue.map(name).join(', ')}.`);
  }
  return parts.join(' ');
}
