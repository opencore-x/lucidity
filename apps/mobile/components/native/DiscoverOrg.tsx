import * as React from 'react';
import { Alert } from 'react-native';
import { HStack, VStack, Text, Spacer, Button } from '@expo/ui/swift-ui';
import { font, foregroundStyle, disabled } from '@/lib/ui/modifiers';
import { Monogram } from '@/components/native/Monogram';
import { useRequestToJoin } from '@/hooks/useOrganizations';
import type { OrganizationPreview } from '@lucidity/shared';

const MUTED = '#8E8E93';

/**
 * An organization whose verified email domain matches yours, offered before you
 * ask for it. This is Linear's `availableOrganizations`, and it's the thing that
 * makes onboarding self-serve: sign up with a work address and the place you
 * belong is already on screen, with a member count so you can tell it's the real
 * one.
 *
 * Anyone on a personal address sees nothing here and joins by link instead,
 * which at a company like Neucleosoft is a good share of people.
 *
 * Shared between Settings → Organizations and the Projects banner, because the
 * two surfaces answering the same question differently is how you end up with
 * one of them quietly going stale.
 */
export function DiscoverOrgRow({
  preview,
  onJoin,
  pending,
}: {
  preview: OrganizationPreview;
  onJoin: () => void;
  pending: boolean;
}) {
  const label = preview.joinMode === 'auto_join' ? 'Join' : 'Ask to join';
  return (
    <HStack spacing={12}>
      <Monogram
        name={preview.name}
        handle={preview.handle}
        avatarUrl={preview.avatarUrl}
        size={28}
      />
      <VStack alignment="leading" spacing={1}>
        <Text>{preview.name}</Text>
        <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
          {`${preview.memberCount} ${preview.memberCount === 1 ? 'member' : 'members'}`}
        </Text>
      </VStack>
      <Spacer />
      {preview.requestPending ? (
        <Text modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>Requested</Text>
      ) : (
        <Button label={label} onPress={onJoin} modifiers={[disabled(pending)]} />
      )}
    </HStack>
  );
}

/**
 * Joining is one tap when the domain is set to auto_join and a request otherwise,
 * and the caller can't tell which until the server answers — so say which one
 * happened rather than leaving the row looking like nothing occurred.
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
