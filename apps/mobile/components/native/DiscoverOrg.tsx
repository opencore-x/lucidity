import { HStack, VStack, Text, Spacer, Button } from '@expo/ui/swift-ui';
import { font, foregroundStyle, disabled } from '@/lib/ui/modifiers';
import { Monogram } from '@/components/native/Monogram';
import type { OrganizationPreview } from '@lucidity/shared';

// `useJoinDiscoverable` moved to a module with no twin of its own so the Android twin of this
// file can re-export the same copy. See the note there for why a twin can't just import it.
export * from './joinDiscoverable';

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
