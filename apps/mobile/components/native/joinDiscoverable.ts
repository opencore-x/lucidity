import * as React from 'react';
import { Alert } from 'react-native';
import { useRequestToJoin } from '@/hooks/useOrganizations';
import type { OrganizationPreview } from '@lucidity/shared';

/**
 * Joining is one tap when the domain is set to auto_join and a request otherwise,
 * and the caller can't tell which until the server answers, so say which one
 * happened rather than leaving the row looking like nothing occurred.
 *
 * Lives on its own rather than beside `DiscoverOrgRow` because there is no SwiftUI in it and
 * both platforms want exactly this. `DiscoverOrg.android.tsx` cannot reach it by importing
 * './DiscoverOrg': Metro resolves the platform extension first, so that specifier comes back
 * to the twin itself and recurses until the stack blows. Anything two twins share has to sit
 * in a third module with no twin of its own, same arrangement as `monogramIdentity` and
 * `cardTokens`. Both `DiscoverOrg.tsx` and its twin re-export this file, so
 * `useJoinDiscoverable` stays importable from `@/components/native/DiscoverOrg` on either
 * platform and no call site changed.
 */
export function useJoinDiscoverable() {
  const requestToJoin = useRequestToJoin();

  const join = React.useCallback(
    (preview: OrganizationPreview) => {
      requestToJoin.mutate(preview.id, {
        onSuccess: (result) => {
          if (result.status === 'requested') {
            Alert.alert('Asked to join', `An admin at ${preview.name} has to approve it.`);
          }
        },
        onError: (e: unknown) =>
          Alert.alert('Could not join', (e as Error)?.message ?? 'Something went wrong'),
      });
    },
    [requestToJoin]
  );

  return { join, pending: requestToJoin.isPending };
}
