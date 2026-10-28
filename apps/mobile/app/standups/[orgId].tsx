import * as React from 'react';
import { View, ActivityIndicator, Alert, Platform, Keyboard } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  Text as UIText,
  TextField,
  Picker,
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
  disabled,
  pickerStyle,
  tag,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { LoadFailed } from '@/components/native/LoadFailed';
import { useStandups, useCreateStandup } from '@/hooks/useStandup';
import { useProjects } from '@/hooks/useProjects';
import { useOrganization } from '@/hooks/useOrganizations';
import { useCommandOrganization } from '@/hooks/useCommandScreen';

const MUTED = '#8E8E93';

/**
 * The standups you're in at one organization.
 *
 * Several, not one. A company has several teams on several projects and they do
 * not all want to read each other's updates — a single company-wide thread is the
 * one everybody mutes. You only see the ones you're actually in, so this list is
 * short and it's yours.
 */
export default function StandupsScreen() {
  const { orgId } = useLocalSearchParams<{ orgId: string }>();
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';
  const chevron = COLORS[scheme].mutedForeground;

  const { data: standups = [], isLoading, isError, error, refetch } = useStandups(orgId);
  const { data: org } = useOrganization(orgId);
  useCommandOrganization(orgId);
  const { data: allProjects = [] } = useProjects();
  const createStandup = useCreateStandup(orgId);

  const orgProjects = React.useMemo(
    () => allProjects.filter((p) => p.organizationId === orgId && !p.isArchived),
    [allProjects, orgId],
  );

  const [creating, setCreating] = React.useState(false);
  const [name, setName] = React.useState('');
  const [projectId, setProjectId] = React.useState('');
  const [createError, setCreateError] = React.useState<string | null>(null);
  const saving = React.useRef(false);

  const isAdmin = org?.viewerRole === 'owner' || org?.viewerRole === 'admin';

  // On iOS, name first, then which project it's for. Two prompts rather than a form,
  // because a standup is two facts and a sheet for it would be more screen than
  // decision. Multi-project standups exist server-side; this creates the common
  // one-project case and the rest can be added when someone actually needs it.
  const handleCreate = React.useCallback(() => {
    if (orgProjects.length === 0) {
      Alert.alert(
        'No projects yet',
        'A standup covers a project — that is who ends up in it. Make one first.',
      );
      return;
    }
    if (Platform.OS === 'android') {
      setName('');
      setProjectId(orgProjects[0].id);
      setCreateError(null);
      setCreating(true);
      return;
    }
    Alert.prompt('New standup', 'What is this team called?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Next',
        onPress: (title?: string) => {
          const trimmed = title?.trim();
          if (!trimmed) return;
          Alert.alert(
            'Which project?',
            'Everyone on it gets added — the owner, its members, and anyone holding a task.',
            [
              { text: 'Cancel', style: 'cancel' },
              ...orgProjects.slice(0, 8).map((p) => ({
                text: p.name,
                onPress: () =>
                  createStandup.mutate(
                    { title: trimmed, projectIds: [p.id] },
                    {
                      onError: (e: unknown) =>
                        Alert.alert(
                          'Could not start it',
                          (e as Error)?.message ?? 'Something went wrong',
                        ),
                    },
                  ),
              })),
            ],
          );
        },
      },
    ]);
  }, [orgProjects, createStandup]);

  const saveAndroidStandup = async () => {
    if (
      !isAdmin ||
      !name.trim() ||
      !orgProjects.some((project) => project.id === projectId) ||
      saving.current
    )
      return;
    saving.current = true;
    setCreateError(null);
    try {
      await createStandup.mutateAsync({ title: name.trim(), projectIds: [projectId] });
      setCreating(false);
      Keyboard.dismiss();
    } catch (error) {
      setCreateError(
        error instanceof Error ? error.message : 'Could not start it. Please try again.',
      );
    } finally {
      saving.current = false;
    }
  };

  if (isLoading) {
    return (
      <>
        <Stack.Screen options={{ title: 'Standups' }} />
        <View style={[layout.center, { backgroundColor: COLORS[scheme].background }]}>
          <ActivityIndicator size="large" />
        </View>
      </>
    );
  }

  return (
    <>
      <Stack.Screen options={{ title: 'Standups' }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List
          modifiers={[
            listStyle('insetGrouped'),
            refreshable(async () => {
              await refetch();
            }),
          ]}>
          {/* Before the empty case, so a dropped request can't render as "you're in
              no standups" — which reads as a fact rather than a failure. */}
          {isError ? (
            <Section>
              <LoadFailed what="the standups" error={error} />
            </Section>
          ) : (
            <Section
              footer={
                <UIText>
                  You only see the ones you&apos;re in. Membership comes from the projects a
                  standup covers.
                </UIText>
              }>
              {standups.length === 0 ? (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 32 }),
                  ]}>
                  {isAdmin
                    ? 'No standups yet. Start one for a team below.'
                    : 'You are not in a standup here yet.'}
                </UIText>
              ) : (
                standups.map((s) => (
                  <Button
                    key={s.id}
                    onPress={() => router.push(`/standup/${s.id}`)}
                    modifiers={[buttonStyle('plain')]}>
                    <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                      <Image systemName="person.2.fill" size={15} color={accent} />
                      <VStack alignment="leading" spacing={1}>
                        <UIText>{s.title ?? 'Standup'}</UIText>
                        <UIText modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                          {`${s.projects.map((p) => p.name).join(', ') || 'No projects'} · ${
                            s.memberCount
                          } ${s.memberCount === 1 ? 'person' : 'people'}`}
                        </UIText>
                      </VStack>
                      <Spacer />
                      <Image systemName="chevron.right" size={13} color={chevron} />
                    </HStack>
                  </Button>
                ))
              )}
            </Section>
          )}

          {/* Admins only, and the server enforces it too. A standup is a place
              people are expected to show up to, so anyone being able to conjure one
              is how you end up with five overlapping threads. */}
          {isAdmin && creating && Platform.OS === 'android' ? (
            <Section
              title="New standup"
              footer={
                <UIText>
                  Everyone on the project gets added, including its owner, members and task
                  assignees.
                </UIText>
              }>
              <TextField
                placeholder="Team name"
                onTextChange={setName}
                modifiers={[disabled(createStandup.isPending)]}
              />
              <Picker
                label="Project"
                selection={projectId}
                onSelectionChange={(value) => setProjectId(String(value))}
                modifiers={[pickerStyle('menu'), disabled(createStandup.isPending)]}>
                {orgProjects.map((project) => (
                  <UIText key={project.id} modifiers={[tag(project.id)]}>
                    {project.name}
                  </UIText>
                ))}
              </Picker>
              {createError ? (
                <UIText modifiers={[foregroundStyle(colorScheme === 'dark' ? '#FFB4A9' : '#B3261E')]}>{createError}</UIText>
              ) : null}
              <Button
                label={createStandup.isPending ? 'Starting…' : 'Start standup'}
                onPress={() => void saveAndroidStandup()}
                modifiers={[
                  disabled(
                    createStandup.isPending ||
                      !name.trim() ||
                      !orgProjects.some((project) => project.id === projectId),
                  ),
                ]}
              />
              <Button
                label="Cancel"
                onPress={() => {
                  setCreating(false);
                  Keyboard.dismiss();
                }}
                modifiers={[disabled(createStandup.isPending)]}
              />
            </Section>
          ) : isAdmin ? (
            <Section>
              <Button onPress={handleCreate} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName="plus.circle.fill"
                    size={17}
                    color={accent}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <UIText>Start a standup</UIText>
                  <Spacer />
                </HStack>
              </Button>
            </Section>
          ) : null}

          <ListBottomInset />
        </List>
      </Host>
    </>
  );
}
