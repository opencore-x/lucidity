import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Text,
  Image,
  Spacer,
  Button,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  buttonStyle,
  contentShape,
  shapes,
  frame,
  font,
  foregroundStyle,
  refreshable,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { Monogram } from '@/components/native/Monogram';
import {
  useOrganizations,
  useDiscoverableOrganizations,
  useCreateOrganization,
  useRequestToJoin,
} from '@/hooks/useOrganizations';
import type { Organization, OrganizationPreview } from '@lucidity/shared';

const MUTED = '#8E8E93';

const ROLE_LABEL: Record<string, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest',
};

function OrgRow({
  org,
  chevron,
  onPress,
}: {
  org: Organization;
  chevron: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      {/* contentShape or only the text and avatar are live — a Spacer's gap is
          dead to touch in a plain Button, which is most of the row. */}
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Monogram name={org.name} handle={org.slug} avatarUrl={org.avatarUrl} size={28} />
        <VStack alignment="leading" spacing={1}>
          <Text>{org.name}</Text>
          {org.viewerRole ? (
            <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
              {ROLE_LABEL[org.viewerRole] ?? org.viewerRole}
            </Text>
          ) : null}
        </VStack>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={chevron} />
      </HStack>
    </Button>
  );
}

/**
 * One org you could join but aren't in — your email domain matches a verified
 * one. This is Linear's `availableOrganizations`, and it's the thing that makes
 * onboarding self-serve: sign up with a work address and the place you belong is
 * already on screen, with a member count so you can tell it's the real one.
 *
 * Anyone on a personal address sees nothing here and joins by link instead,
 * which at a company like Neucleosoft is a good share of people.
 */
function DiscoverRow({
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
        handle={preview.slug}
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
        <Button label={label} onPress={onJoin} />
      )}
    </HStack>
  );
}

/**
 * Organizations you belong to, and any your email domain says you could.
 *
 * Reached from Settings rather than the tab bar. There is deliberately no
 * workspace switcher anywhere in the app — an org is a namespace a project lives
 * in, not a mode you're in, so Today and Week stay cross-org and this screen is
 * about membership rather than context.
 */
export default function OrganizationsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const chevron = COLORS[scheme].mutedForeground;

  const { data: orgs = [], refetch: refetchOrgs } = useOrganizations();
  const { data: discoverable = [], refetch: refetchDiscover } =
    useDiscoverableOrganizations();
  const createOrg = useCreateOrganization();
  const requestToJoin = useRequestToJoin();

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchOrgs(), refetchDiscover()]);
  }, [refetchOrgs, refetchDiscover]);

  // One question. The slug is derived from the name server-side and can be
  // edited after — asking for both up front is the step Linear removed.
  const handleCreate = React.useCallback(() => {
    Alert.prompt(
      'New organization',
      'What is it called?',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create',
          onPress: (name?: string) => {
            const trimmed = name?.trim();
            if (!trimmed) return;
            // Surface the failure. A silent mutation leaves the list looking
            // exactly like "you have no organizations", which is the same trap
            // as rendering a failed fetch as an empty state.
            createOrg.mutate(
              { name: trimmed },
              {
                onError: (e: unknown) =>
                  Alert.alert(
                    'Could not create it',
                    (e as Error)?.message ?? 'Something went wrong'
                  ),
              }
            );
          },
        },
      ],
      'plain-text'
    );
  }, [createOrg]);

  const handleJoin = React.useCallback(
    (preview: OrganizationPreview) => {
      requestToJoin.mutate(preview.id, {
        onSuccess: (result) => {
          if (result.status === 'requested') {
            Alert.alert('Asked to join', `An admin at ${preview.name} has to approve it.`);
          }
        },
      });
    },
    [requestToJoin]
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Organizations' }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped'), refreshable(onRefresh)]}>
          {orgs.length > 0 ? (
            <Section title="Yours">
              {orgs.map((org) => (
                <OrgRow
                  key={org.id}
                  org={org}
                  chevron={chevron}
                  onPress={() => router.push(`/organizations/${org.id}`)}
                />
              ))}
            </Section>
          ) : null}

          {discoverable.length > 0 ? (
            <Section
              title="From your email"
              footer={
                <Text>
                  These match the domain on your address. Anyone using a personal address
                  needs an invite link instead.
                </Text>
              }>
              {discoverable.map((p) => (
                <DiscoverRow
                  key={p.id}
                  preview={p}
                  pending={requestToJoin.isPending}
                  onJoin={() => handleJoin(p)}
                />
              ))}
            </Section>
          ) : null}

          <Section
            footer={
              <Text>
                An organization holds shared projects. Your inbox, journal and notes stay
                yours and follow you if you leave.
              </Text>
            }>
            <Button onPress={handleCreate} modifiers={[buttonStyle('plain')]}>
              <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                <Image
                  systemName="plus.circle.fill"
                  size={17}
                  color={scheme === 'dark' ? '#0A84FF' : '#007AFF'}
                  modifiers={[frame({ width: 26, alignment: 'center' })]}
                />
                <Text>Create an organization</Text>
                <Spacer />
              </HStack>
            </Button>
          </Section>
        </List>
      </Host>
    </>
  );
}
