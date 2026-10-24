import * as React from 'react';
import { Alert, Platform, Keyboard } from 'react-native';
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
  TextField,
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
  disabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip } from '@/components/native/OrgChips';
import { DiscoverOrgRow, useJoinDiscoverable } from '@/components/native/DiscoverOrg';
import {
  useOrganizations,
  useDiscoverableOrganizations,
  useCreateOrganization,
} from '@/hooks/useOrganizations';
import type { Organization } from '@lucidity/shared';

const MUTED = '#8E8E93';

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
        <Monogram name={org.name} handle={org.handle} avatarUrl={org.avatarUrl} size={28} />
        <VStack alignment="leading" spacing={1}>
          <Text>{org.name}</Text>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
            {`@${org.handle}`}
          </Text>
        </VStack>
        <Spacer />
        {org.viewerRole ? <OrgRoleChip role={org.viewerRole} /> : null}
        <Image systemName="chevron.right" size={13} color={chevron} />
      </HStack>
    </Button>
  );
}

/**
 * Organizations you belong to, and any your email domain says you could.
 *
 * Reached from Settings rather than the tab bar. There is deliberately no
 * workspace switcher anywhere in the app — an org is a namespace a project lives
 * in, not a mode you're in, so Today stays cross-org and this screen is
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
  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState('');
  const [createError, setCreateError] = React.useState<string | null>(null);
  const saving = React.useRef(false);
  const { join, pending: joinPending } = useJoinDiscoverable();

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchOrgs(), refetchDiscover()]);
  }, [refetchOrgs, refetchDiscover]);

  // One question. The handle is derived from the name server-side and can be
  // edited after — asking for both up front is the step Linear removed.
  const handleCreate = React.useCallback(() => {
    if (Platform.OS === 'android') {
      setName('');
      setCreateError(null);
      setCreating(true);
      return;
    }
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

  const saveAndroidOrganization = async () => {
    const trimmed = name.trim();
    if (!trimmed || saving.current) return;
    saving.current = true;
    setCreateError(null);
    try {
      await createOrg.mutateAsync({ name: trimmed });
      setCreating(false);
      Keyboard.dismiss();
    } catch (error) {
      setCreateError(error instanceof Error ? error.message : 'Could not create it. Please try again.');
    } finally {
      saving.current = false;
    }
  };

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
                  onPress={() => router.push(`/org/${org.handle}`)}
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
                <DiscoverOrgRow
                  key={p.id}
                  preview={p}
                  pending={joinPending}
                  onJoin={() => join(p)}
                />
              ))}
            </Section>
          ) : null}

          {creating ? (
            <Section title="New organization" footer={createError ? <Text>{createError}</Text> : undefined}>
              <TextField
                placeholder="Organization name"
                onTextChange={setName}
                modifiers={[frame({ maxWidth: Infinity }), disabled(createOrg.isPending)]}
              />
              <Button label={createOrg.isPending ? 'Creating…' : 'Create organization'}
                onPress={() => void saveAndroidOrganization()}
                modifiers={[buttonStyle('plain'), disabled(!name.trim() || createOrg.isPending)]} />
              <Button label="Cancel" onPress={() => { setCreating(false); Keyboard.dismiss(); }}
                modifiers={[buttonStyle('plain'), disabled(createOrg.isPending)]} />
            </Section>
          ) : <Section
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
          </Section>}
        </List>
      </Host>
    </>
  );
}
