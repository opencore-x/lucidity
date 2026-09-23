import * as React from 'react';
import { Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Text as UIText,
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
  padding,
  lineLimit,
  multilineTextAlignment,
  refreshable,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip, ProjectVisibilityChip } from '@/components/native/OrgChips';
import { useCreateProject } from '@/hooks/useProjects';
import { useOrganizationProfile, useLeaveOrganization } from '@/hooks/useOrganizations';

const MUTED = '#8E8E93';
const DESTRUCTIVE = '#FF3B30';

/**
 * An organization's page, at /org/<handle> — the GitHub-shaped one.
 *
 * This is the public face: who they are, what they're working on, who's in it.
 * The management controls live on their own screen behind a Manage row, the way
 * GitHub keeps an org's profile and its settings apart, because the profile is
 * something you link people to and settings are something four people ever open.
 *
 * What's listed depends on the viewer — a member sees every project, everyone
 * else sees only the public ones. The org's existence isn't a secret; its work is.
 */
export default function OrgProfileScreen() {
  const { handle } = useLocalSearchParams<{ handle: string }>();
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const { data: org, isLoading, refetch } = useOrganizationProfile(handle);
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const createProject = useCreateProject();

  // A guest is scoped to the projects they've been added to, so they don't get
  // to start new ones. Everyone else in the org does.
  const canCreate =
    org?.viewerRole === 'owner' || org?.viewerRole === 'admin' || org?.viewerRole === 'member';

  const handleNewProject = React.useCallback(() => {
    if (!org) return;
    Alert.prompt(
      `New project in ${org.name}`,
      'Everyone in the organization will be able to see it.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Create',
          onPress: (name?: string) => {
            const trimmed = name?.trim();
            if (!trimmed) return;
            createProject.mutate(
              { name: trimmed, isArchived: false, organizationId: org.id },
              {
                onSuccess: () => refetch(),
                onError: (e: unknown) =>
                  Alert.alert('Could not create it', (e as Error)?.message ?? 'Try again'),
              },
            );
          },
        },
      ],
      'plain-text',
    );
  }, [org, createProject, refetch]);
  const leave = useLeaveOrganization();

  const onRefresh = React.useCallback(async () => {
    await refetch();
  }, [refetch]);

  const isAdmin = org?.viewerRole === 'owner' || org?.viewerRole === 'admin';

  /**
   * Leaving is a real exit, so it asks first and says what it costs. The server
   * refuses the last owner — surfaced rather than swallowed, since "nothing
   * happened" is the worst possible answer to tapping this.
   */
  const handleLeave = React.useCallback(() => {
    if (!org) return;
    Alert.alert(
      `Leave ${org.name}?`,
      'You lose access to its projects. Anything you created stays, and your own inbox, journal and notes are untouched.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Leave',
          style: 'destructive',
          onPress: () =>
            leave.mutate(org.id, {
              onSuccess: () => router.back(),
              onError: (e: unknown) =>
                Alert.alert('Could not leave', (e as Error)?.message ?? 'Try again'),
            }),
        },
      ]
    );
  }, [org, leave, router]);

  if (!org) {
    return (
      <>
        <Stack.Screen options={{ title: isLoading ? '' : 'Not found' }} />
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List modifiers={[listStyle('insetGrouped')]}>
            {!isLoading ? (
              <Section>
                <UIText modifiers={[foregroundStyle(MUTED)]}>
                  No organization goes by that handle.
                </UIText>
              </Section>
            ) : null}
          </List>
        </Host>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: org.name }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped'), refreshable(onRefresh)]}>
          <Section>
            <VStack
              spacing={10}
              modifiers={[
                frame({ maxWidth: Infinity, alignment: 'center' }),
                padding({ vertical: 20 }),
              ]}>
              <Monogram
                name={org.name}
                handle={org.handle}
                avatarUrl={org.avatarUrl}
                size={86}
              />
              <UIText modifiers={[font({ size: 24, weight: 'bold' }), lineLimit(1)]}>
                {org.name}
              </UIText>
              <UIText
                modifiers={[font({ size: 16 }), foregroundStyle(MUTED), lineLimit(1)]}>
                {`@${org.handle}`}
              </UIText>
              {org.description ? (
                <UIText
                  modifiers={[
                    font({ size: 15 }),
                    // Named, not undefined — undefined is flat black in RN, which
                    // is invisible in dark mode and fine in light.
                    foregroundStyle(COLORS[scheme].foreground),
                    lineLimit(3),
                    multilineTextAlignment('center'),
                    padding({ horizontal: 24 }),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                  ]}>
                  {org.description}
                </UIText>
              ) : null}
              <HStack spacing={8}>
                {org.viewerRole ? <OrgRoleChip role={org.viewerRole} /> : null}
                <HStack spacing={4}>
                  <Image systemName="person.2.fill" size={12} color={MUTED} />
                  <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                    {`${org.memberCount} ${org.memberCount === 1 ? 'member' : 'members'}`}
                  </UIText>
                </HStack>
              </HStack>
            </VStack>
          </Section>

          <Section title={`Projects (${org.projects.length})`}>
            {org.projects.length === 0 ? (
              <UIText modifiers={[foregroundStyle(MUTED)]}>
                {org.viewerRole
                  ? 'Nothing here yet.'
                  : 'Nothing public here.'}
              </UIText>
            ) : (
              org.projects.map((p) => (
                <Button
                  key={p.id}
                  onPress={() => router.push(`/project/${p.id}`)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <Image
                      key={p.color ?? 'none'}
                      systemName="circle.fill"
                      size={12}
                      color={p.color ?? MUTED}
                    />
                    <UIText>{p.name}</UIText>
                    <ProjectVisibilityChip visibility={p.visibility} />
                    <Spacer />
                    {p.openTasks > 0 ? (
                      <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                        {String(p.openTasks)}
                      </UIText>
                    ) : null}
                    <Image systemName="chevron.right" size={13} color={MUTED} />
                  </HStack>
                </Button>
              ))
            )}

            {/* Creating straight into the org, rather than making one personally
                and then moving it. Members and above only — a guest works on
                projects they've been added to, they don't start new ones. */}
            {canCreate ? (
              <Button onPress={handleNewProject} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image systemName="plus.circle.fill" size={13} color={accent} />
                  <UIText modifiers={[foregroundStyle(accent)]}>New project</UIText>
                  <Spacer />
                </HStack>
              </Button>
            ) : null}
          </Section>

          {/* Members and above only: procurement is an org-wide surface and a guest
              reaches named projects, not the organization. The server refuses them
              outright, so offering the row would be a promise it won't keep. */}
          {org.viewerRole && org.viewerRole !== 'guest' ? (
            <Section>
              <Button
                onPress={() => router.push(`/procurement/${org.id}`)}
                modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image systemName="shippingbox.fill" size={15} color={accent} />
                  <UIText>Procurement</UIText>
                  <Spacer />
                  <Image systemName="chevron.right" size={13} color={MUTED} />
                </HStack>
              </Button>
              <Button
                onPress={() => router.push(`/standups/${org.id}`)}
                modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image systemName="person.2.fill" size={15} color={accent} />
                  <UIText>Standups</UIText>
                  <Spacer />
                  <Image systemName="chevron.right" size={13} color={MUTED} />
                </HStack>
              </Button>
            </Section>
          ) : null}

          {org.viewerRole ? (
            <Section title="People">
              {org.members.map((m) => (
                <Button
                  key={m.userId}
                  onPress={() => (m.handle ? router.push(`/profile/${m.handle}`) : undefined)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <Monogram
                      name={m.name}
                      handle={m.handle}
                      avatarUrl={m.avatarUrl}
                      size={28}
                    />
                    <UIText>{m.name}</UIText>
                    <Spacer />
                    <OrgRoleChip role={m.role} />
                  </HStack>
                </Button>
              ))}
              {org.memberCount > org.members.length ? (
                <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                  {`and ${org.memberCount - org.members.length} more`}
                </UIText>
              ) : null}
            </Section>
          ) : null}

          {org.viewerRole ? (
            <Section>
              <Button onPress={handleLeave} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName="rectangle.portrait.and.arrow.right"
                    size={17}
                    color={DESTRUCTIVE}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <UIText modifiers={[foregroundStyle(DESTRUCTIVE)]}>
                    Leave organization
                  </UIText>
                  <Spacer />
                </HStack>
              </Button>
            </Section>
          ) : null}

          {isAdmin ? (
            <Section>
              <Button
                onPress={() => router.push(`/organizations/${org.id}`)}
                modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName="gearshape.fill"
                    size={17}
                    color={scheme === 'dark' ? '#0A84FF' : '#007AFF'}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <UIText>Manage organization</UIText>
                  <Spacer />
                  <Image systemName="chevron.right" size={13} color={MUTED} />
                </HStack>
              </Button>
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
