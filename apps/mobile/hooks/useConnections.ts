import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { connectionsApi, handlesApi } from '@/api/social';
import type { ConnectionWithUser } from '@lucidity/shared';

const acceptedKey = ['connections'] as const;
const pendingKey = ['connections', 'pending'] as const;
const outgoingKey = ['connections', 'outgoing'] as const;

/** All three lists move together: accepting turns a pending row into an accepted one,
 *  declining removes it from the list the badge counts. React Query matches keys by
 *  prefix, so invalidating ['connections'] catches the 'pending' and 'outgoing' keys
 *  nested under it — which is why they're keyed that way. Cheaper than reasoning about
 *  which list a given mutation touched, and getting that reasoning wrong shows up as a
 *  stale badge: the sort of thing nobody reports but everybody notices. */
function invalidateAll(queryClient: ReturnType<typeof useQueryClient>) {
  queryClient.invalidateQueries({ queryKey: acceptedKey });
}

export function useConnections() {
  return useQuery({ queryKey: acceptedKey, queryFn: connectionsApi.list });
}

export function usePendingRequests() {
  return useQuery({ queryKey: pendingKey, queryFn: connectionsApi.pending });
}

export function useOutgoingRequests() {
  return useQuery({ queryKey: outgoingKey, queryFn: connectionsApi.outgoing });
}

/** Count for the Chat tab badge. */
export function usePendingRequestCount(): number {
  const { data } = usePendingRequests();
  return data?.length ?? 0;
}

/**
 * Look up a handle. Deliberately NOT auto-run — pass a handle only once the user has
 * stopped typing, since this endpoint is rate-limited (60/min) and a per-keystroke
 * call would burn that in a few seconds of typing.
 */
export function useHandleLookup(handle: string | null, expectedUserId?: string) {
  return useQuery({
    queryKey: expectedUserId ? ['handleLookup', handle, expectedUserId] : ['handleLookup', handle],
    queryFn: async () => {
      const person = await handlesApi.byHandle(handle!);
      if (expectedUserId && person.id !== expectedUserId) throw Error('This handle now belongs to someone else.');
      return person;
    },
    enabled: Boolean(handle && handle.length >= 3),
    retry: false, // a 404 is the answer, not a failure worth retrying
  });
}

/**
 * The projects you and this person are both in — the "Shared with you" section.
 *
 * Keyed off the handle rather than the user id so it invalidates naturally with the
 * lookup above. Not run for your own handle: the server answers [] there, but skipping
 * the call means the section never flashes empty on your own profile.
 */
export function useSharedProjects(handle: string | null, enabled = true) {
  return useQuery({
    queryKey: ['sharedProjects', handle],
    queryFn: () => handlesApi.sharedProjects(handle!),
    enabled: Boolean(handle) && enabled,
    retry: false,
  });
}

export function useRequestConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (handle: string) => connectionsApi.request(handle),
    onSettled: () => invalidateAll(queryClient),
  });
}

export function useAcceptConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => connectionsApi.accept(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: acceptedKey });
      const previousPending =
        queryClient.getQueryData<ConnectionWithUser[]>(pendingKey);
      // Drop it from pending immediately — the row is about to stop being actionable,
      // and leaving it there means the Accept button stays tappable after being tapped.
      queryClient.setQueryData<ConnectionWithUser[]>(pendingKey, (old) =>
        old?.filter((c) => c.id !== id),
      );
      return { previousPending };
    },
    onError: (_err, _id, context) => {
      if (context?.previousPending) {
        queryClient.setQueryData(pendingKey, context.previousPending);
      }
    },
    onSettled: () => invalidateAll(queryClient),
  });
}

export function useDeclineConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => connectionsApi.decline(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: acceptedKey });
      const previousPending =
        queryClient.getQueryData<ConnectionWithUser[]>(pendingKey);
      queryClient.setQueryData<ConnectionWithUser[]>(pendingKey, (old) =>
        old?.filter((c) => c.id !== id),
      );
      return { previousPending };
    },
    onError: (_err, _id, context) => {
      if (context?.previousPending) {
        queryClient.setQueryData(pendingKey, context.previousPending);
      }
    },
    onSettled: () => invalidateAll(queryClient),
  });
}

/** Removes an accepted connection, or cancels an outgoing request — same endpoint,
 *  so the optimistic update has to touch both lists. */
export function useRemoveConnection() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => connectionsApi.remove(id),
    onMutate: async (id) => {
      await queryClient.cancelQueries({ queryKey: acceptedKey });
      const previousAccepted =
        queryClient.getQueryData<ConnectionWithUser[]>(acceptedKey);
      const previousOutgoing =
        queryClient.getQueryData<ConnectionWithUser[]>(outgoingKey);
      const drop = (old?: ConnectionWithUser[]) => old?.filter((c) => c.id !== id);
      queryClient.setQueryData<ConnectionWithUser[]>(acceptedKey, drop);
      queryClient.setQueryData<ConnectionWithUser[]>(outgoingKey, drop);
      return { previousAccepted, previousOutgoing };
    },
    onError: (_err, _id, context) => {
      if (context?.previousAccepted) {
        queryClient.setQueryData(acceptedKey, context.previousAccepted);
      }
      if (context?.previousOutgoing) {
        queryClient.setQueryData(outgoingKey, context.previousOutgoing);
      }
    },
    onSettled: () => invalidateAll(queryClient),
  });
}
