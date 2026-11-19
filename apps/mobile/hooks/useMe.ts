import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { meApi, handlesApi, type Me } from '@/api/social';
import type { PublicProfile } from '@lucidity/shared';

const meKey = ['me'] as const;

/**
 * The signed-in user as the API sees them.
 *
 * Not the same thing as Clerk's `useUser()`: message and connection rows reference the
 * Lucidity user id, and Clerk's id is a different namespace. Anything comparing against
 * `senderUserId` or `requesterId` needs this one.
 */
export function useMe() {
  return useQuery({ queryKey: meKey, queryFn: meApi.get, staleTime: 60_000 });
}

/** The Lucidity user id, or null while it's still loading. */
export function useMyUserId(): string | null {
  return useMe().data?.id ?? null;
}

/**
 * Whether the user still owes us a handle.
 *
 * Returns null while unknown rather than false, so a gate can wait instead of briefly
 * deciding "has one" and letting the app through before the answer arrives.
 */
export function useNeedsHandle(): boolean | null {
  const { data, isLoading } = useMe();
  if (isLoading || !data) return null;
  return data.handle === null;
}

export function useClaimHandle() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (handle: string) => handlesApi.claim(handle),
    onSuccess: (claimed) => {
      // Patch rather than invalidate: the gate is watching this value, and a refetch
      // round-trip would leave it briefly still handle-less and re-show itself.
      queryClient.setQueryData<Me>(meKey, (old) =>
        old ? { ...old, handle: claimed.handle } : old,
      );
    },
  });
}

/**
 * Edit your own display name and bio.
 *
 * Writes through to the handle lookup as well as `me`, because your own profile screen
 * reads the person from `['handleLookup', handle]` — the same query it uses for
 * everyone else. Patching only `me` would save the bio and leave the screen you just
 * came back to still showing the old one until something happened to refetch it.
 */
export function useUpdateProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: meApi.update,
    onSuccess: (updated) => {
      queryClient.setQueryData<Me>(meKey, updated);
      if (updated.handle) {
        queryClient.setQueriesData<PublicProfile>(
          { queryKey: ['handleLookup', updated.handle] },
          (old) => (old?.id === updated.id ? { ...old, name: updated.name, bio: updated.bio } : old),
        );
      }
    },
  });
}

/** Debounced availability check for the picker. Pass null while the user is mid-typing;
 *  the endpoint is rate-limited (60/min) so a per-keystroke call would exhaust it in
 *  about a minute of normal typing. */
export function useHandleAvailability(handle: string | null) {
  return useQuery({
    queryKey: ['handleAvailable', handle],
    queryFn: () => handlesApi.available(handle!),
    enabled: Boolean(handle && handle.length >= 3),
    retry: false,
    staleTime: 10_000,
  });
}
