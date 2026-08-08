import * as React from 'react';
import { View, ActivityIndicator } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  Picker,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  refreshable,
  frame,
  font,
  foregroundStyle,
  buttonStyle,
  contentShape,
  shapes,
  padding,
  listRowInsets,
  pickerStyle,
  tag,
} from '@/lib/ui/modifiers';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { UserMenu } from '@/components/user-menu';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { useRequests } from '@/hooks/useRequests';
import { useStandups } from '@/hooks/useStandup';

const MUTED = '#8E8E93';

/**
 * Where your team's work lives: procurement, standups, the org's projects.
 *
 * This screen exists because those were four taps deep in Settings — under
 * Settings → Organizations → the org — and nobody discovers a daily surface by
 * going looking in settings. Procurement and standups are things people do every
 * morning, not things they configure once.
 *
 * Deliberately NOT a workspace switcher. Picking an org here changes what THIS
 * screen shows and nothing else: Today stays cross-org, Projects still sections by
 * owner, and no other screen has a mode. An org is a namespace a project lives in,
 * which is the call this app has made since M11.
 *
 * Administration stays in Settings. Membership, domains and invite links are
 * genuinely settings; a purchase request isn't.
 */
export default function TeamScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const chevron = COLORS[scheme].mutedForeground;

  const {
    data: orgs = [],
    isLoading,
    isError,
    error,
    refetch,
  } = useOrganizations();
  const { data: allProjects = [], refetch: refetchProjects } = useProjects();

  // Which org this screen is about. Defaults to the first, which is the only one
  // for almost everybody — the picker below only appears when there's a choice.
  const [selectedId, setSelectedId] = React.useState<string | null>(null);
  const org = React.useMemo(
    () => orgs.find((o) => o.id === selectedId) ?? orgs[0],
    [orgs, selectedId],
  );

  const { data: requests = [] } = useRequests(org?.id);
  const { data: standups = [] } = useStandups(org?.id);

  const orgProjects = React.useMemo(
    () => allProjects.filter((p) => p.organizationId === org?.id && !p.isArchived),
    [allProjects, org?.id],
  );

  // What's still in flight, since that's the number that means anything on a queue.
  // "12 requests" including everything ever received is a number nobody acts on.
  const openRequests = React.useMemo(
    () => requests.filter((r) => r.task.status !== 'completed').length,
    [requests],
  );

  const isAdmin = org?.viewerRole === 'owner' || org?.viewerRole === 'admin';
  const { scrollModifier, headerTitle } = useCollapsingTitle(org?.name ?? 'Team');

  const headerRight = React.useCallback(() => <UserMenu />, []);

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetch(), refetchProjects()]);
  }, [refetch, refetchProjects]);

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Team', headerRight }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: org?.name ?? 'Team', headerRight, headerTitle }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List
          modifiers={[
            ...(scrollModifier ? [scrollModifier] : []),
            listStyle('insetGrouped'),
            refreshable(onRefresh),
          ]}>
          {isError ? (
            <Section>
              <LoadFailed what="your organizations" error={error} />
            </Section>
          ) : !org ? (
            <Section>
              <UIText
                modifiers={[
                  foregroundStyle(MUTED),
                  frame({ maxWidth: Infinity, alignment: 'center' }),
                  padding({ vertical: 40 }),
                ]}>
                You are not in an organization yet.
              </UIText>
            </Section>
          ) : (
            <>
              {/* Only when there is actually a choice. A one-option picker is a
                  control that does nothing, and it would imply the app has a mode. */}
              {orgs.length > 1 ? (
                <Section
                  modifiers={[listRowInsets({ top: 8, leading: 0, bottom: 4, trailing: 0 })]}>
                  <Picker
                    selection={org.id}
                    onSelectionChange={(v) => setSelectedId(String(v))}
                    modifiers={[pickerStyle('segmented')]}>
                    {orgs.map((o) => (
                      <UIText key={o.id} modifiers={[tag(o.id)]}>
                        {o.name}
                      </UIText>
                    ))}
                  </Picker>
                </Section>
              ) : null}

              <Section title="Together">
                <Button
                  onPress={() => router.push(`/procurement/${org.id}`)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <Image
                      systemName="shippingbox.fill"
                      size={16}
                      color={accent}
                      modifiers={[frame({ width: 26, alignment: 'center' })]}
                    />
                    <UIText>Procurement</UIText>
                    <Spacer />
                    {openRequests > 0 ? (
                      <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                        {`${openRequests} open`}
                      </UIText>
                    ) : null}
                    <Image systemName="chevron.right" size={13} color={chevron} />
                  </HStack>
                </Button>

                <Button
                  onPress={() => router.push(`/standups/${org.id}`)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <Image
                      systemName="person.2.fill"
                      size={16}
                      color={accent}
                      modifiers={[frame({ width: 26, alignment: 'center' })]}
                    />
                    <UIText>Standups</UIText>
                    <Spacer />
                    {standups.length > 0 ? (
                      <UIText modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                        {String(standups.length)}
                      </UIText>
                    ) : null}
                    <Image systemName="chevron.right" size={13} color={chevron} />
                  </HStack>
                </Button>
              </Section>

              <Section title={`Projects (${orgProjects.length})`}>
                {orgProjects.length === 0 ? (
                  <UIText modifiers={[foregroundStyle(MUTED)]}>Nothing here yet</UIText>
                ) : (
                  orgProjects.map((p) => (
                    <Button
                      key={p.id}
                      onPress={() => router.push(`/project/${p.id}`)}
                      modifiers={[buttonStyle('plain')]}>
                      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                        <Image
                          systemName="circle.fill"
                          size={9}
                          color={p.color ?? MUTED}
                          modifiers={[frame({ width: 26, alignment: 'center' })]}
                        />
                        <VStack alignment="leading" spacing={1}>
                          <UIText>{p.name}</UIText>
                          {p.key ? (
                            <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                              {p.key}
                            </UIText>
                          ) : null}
                        </VStack>
                        <Spacer />
                        <Image systemName="chevron.right" size={13} color={chevron} />
                      </HStack>
                    </Button>
                  ))
                )}
              </Section>

              <Section
                footer={
                  <UIText>
                    People, invite links and domains live in Settings — those are set up
                    once, not used daily.
                  </UIText>
                }>
                <Button
                  onPress={() => router.push(`/org/${org.handle}`)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <Image
                      systemName="building.2.fill"
                      size={16}
                      color={accent}
                      modifiers={[frame({ width: 26, alignment: 'center' })]}
                    />
                    <UIText>{`@${org.handle}`}</UIText>
                    <Spacer />
                    <Image systemName="chevron.right" size={13} color={chevron} />
                  </HStack>
                </Button>
                {isAdmin ? (
                  <Button
                    onPress={() => router.push(`/organizations/${org.id}`)}
                    modifiers={[buttonStyle('plain')]}>
                    <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                      <Image
                        systemName="gearshape.fill"
                        size={16}
                        color={accent}
                        modifiers={[frame({ width: 26, alignment: 'center' })]}
                      />
                      <UIText>Manage</UIText>
                      <Spacer />
                      <Image systemName="chevron.right" size={13} color={chevron} />
                    </HStack>
                  </Button>
                ) : null}
              </Section>
            </>
          )}
          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
