import * as React from 'react';
import {
  Host,
  BottomSheet,
  Group,
  VStack,
  HStack,
  ZStack,
  Spacer,
  Button,
  Image,
  Text,
  List,
  Section,
  Grid,
  ColorPicker,
  Picker,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  presentationDetents,
  presentationDragIndicator,
  buttonStyle,
  glassEffect,
  textFieldStyle,
  font,
  listStyle,
  scrollDismissesKeyboard,
  foregroundStyle,
  onTapGesture,
  contentShape,
  shapes,
  labelsHidden,
  pickerStyle,
  tag,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';
import { Alert } from 'react-native';
import { useRouter } from 'expo-router';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useProjectSheetStore } from '@/stores/projectSheetStore';
import { useUpdateProject, useDeleteProject } from '@/hooks/useProjects';
import { useProjectTaskCounts } from '@/hooks/useTasks';
import { EditableField } from '@/components/native/EditableField';
import { ProjectShareSection } from '@/components/ProjectSheet/ProjectShareSection';
import { useOrganizations } from '@/hooks/useOrganizations';

import type { Project, UpdateProject } from '@lucidity/shared';
import { PROJECT_KEY_PATTERN, deriveProjectKey } from '@lucidity/shared';

/** Picker tag for the personal namespace, since Picker selections are strings. */
const PERSONAL = '__personal__';

const ICON_BLUE = '#0A84FF';
const ICON_SIZE = 22;
const ICON_COL = 30;
// iOS system red for the destructive delete action.
const DESTRUCTIVE_RED = '#FF3B30';
// Secondary label grey, for a value sitting on the trailing edge of a row.
const MUTED_LABEL = '#8E8E93';

// The same 12 swatches the old @gorhom ProjectSheet offered (uppercase #RRGGBB so
// they compare cleanly against the stored color).
const PRESET_COLORS = [
  '#EF4444',
  '#F97316',
  '#F59E0B',
  '#EAB308',
  '#84CC16',
  '#22C55E',
  '#14B8A6',
  '#06B6D4',
  '#3B82F6',
  '#6366F1',
  '#8B5CF6',
  '#EC4899',
];

// The schema stores color as exactly 7 chars (#RRGGBB), so strip any alpha the
// system ColorPicker may hand back and normalize to uppercase.
function normalizeHex(hex: string): string {
  return (hex.length >= 7 ? hex.slice(0, 7) : hex).toUpperCase();
}

/** A tappable preset color circle; the selected one carries a white checkmark. */
function ColorSwatch({
  color,
  selected,
  onPress,
}: {
  color: string;
  selected: boolean;
  onPress: () => void;
}) {
  return (
    <ZStack
      modifiers={[
        frame({ width: 32, height: 32 }),
        contentShape(shapes.circle()),
        onTapGesture(onPress),
      ]}>
      <Image systemName="circle.fill" size={28} color={color} />
      {selected ? <Image systemName="checkmark" size={13} color="#FFFFFF" /> : null}
    </ZStack>
  );
}

/**
 * Single global native (@expo/ui) bottom sheet for editing a project — mounted once
 * at the root (signed-in) and driven by `projectSheetStore.isPresented`. Replaces the
 * old @gorhom ProjectSheet, mirroring GlobalTaskSheet's canonical shell: each
 * BottomSheet sits in its own zero-size absolute Host, and the content Group MUST
 * carry `frame({ maxWidth: Infinity })` or the SwiftUI content collapses and the
 * sheet presents invisibly.
 *
 * Inline name + multiline description, a color picker (preset swatches + the native
 * system ColorPicker for custom), and a destructive delete.
 */
export function GlobalProjectSheet() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';

  const isPresented = useProjectSheetStore((s) => s.isPresented);
  const project = useProjectSheetStore((s) => s.project);
  const { data: orgs = [] } = useOrganizations();
  const closeSheet = useProjectSheetStore((s) => s.closeSheet);
  const onDismissed = useProjectSheetStore((s) => s.onDismissed);
  const setProject = useProjectSheetStore((s) => s.updateProject);

  const router = useRouter();
  // Only for the delete confirmation's count, so an aggregate rather than the rows.
  const { data: taskCounts } = useProjectTaskCounts();
  const deleteProject = useDeleteProject();

  // Optimistic field update; sync the server response back into the store so the
  // open sheet stays fresh (matches GlobalTaskSheet's flow).
  const updateProject = useUpdateProject();
  const handleUpdateField = React.useCallback(
    (data: UpdateProject) => {
      if (!project) return;
      setProject({ ...project, ...data } as Project);
      updateProject.mutate(
        { id: project.id, data },
        { onSuccess: (updated) => setProject(updated) }
      );
    },
    [project, updateProject, setProject]
  );

  // Both project detail and settings may sit behind this sheet. Leave both after deletion.
  const handleDelete = React.useCallback(() => {
    if (!project) return;
    const count = taskCounts?.get(project.id)?.total ?? 0;
    Alert.alert('Delete Project', `Delete "${project.name}" and all ${count} of its tasks?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: () => {
          deleteProject.mutate(project.id, {
            onSuccess: () => {
              closeSheet();
              router.dismissTo('/(tabs)/(projects)/projects');
            },
            onError: (error) => Alert.alert('Could not delete project', error.message),
          });
        },
      },
    ]);
  }, [project, taskCounts, closeSheet, deleteProject, router]);

  // While a field is focused, the top-bar close button becomes a "Done" button that
  // blurs the field (the explicit save affordance for the multiline description).
  const [isEditingText, setIsEditingText] = React.useState(false);
  // EditableField keeps native text state; remount it to discard an aborted rename.
  const [nameFieldRevision, setNameFieldRevision] = React.useState(0);
  const blurFieldRef = React.useRef<(() => void) | null>(null);
  const handleFieldFocus = React.useCallback((blur: () => void) => {
    blurFieldRef.current = blur;
    setIsEditingText(true);
  }, []);
  const handleFieldBlur = React.useCallback(() => setIsEditingText(false), []);

  // A key the server rejects has to say so — silently reverting to the old value
  // reads as the field being broken.
  const commitKey = React.useCallback(
    (next: string) => {
      if (!project) return;
      setProject({ ...project, key: next } as Project);
      updateProject.mutate(
        { id: project.id, data: { key: next } },
        {
          onSuccess: (updated) => setProject(updated),
          onError: (err: Error) => {
            setProject({ ...project });
            Alert.alert('That key is taken', err.message);
          },
        }
      );
    },
    [project, updateProject, setProject]
  );

  // The shape check lives here as well as on the server so the common typo answers
  // instantly; the server still enforces it.
  const handleCommitKey = React.useCallback(
    (text: string) => {
      if (!project) return;
      const next = text.trim().toUpperCase();
      if (!next || next === project.key) return;
      if (!PROJECT_KEY_PATTERN.test(next)) {
        Alert.alert(
          'That key won’t work',
          'A key is 2 to 6 letters or digits and starts with a letter — LUCI, PROC, K32C.'
        );
        setProject({ ...project });
        return;
      }
      commitKey(next);
    },
    [project, commitKey, setProject]
  );

  // Polaroid becomes Rewind and POLA stops meaning anything to whoever reads it
  // next. Offer the rename instead of doing it: the key is the part people have
  // already quoted elsewhere, so it's their call, not a side effect of editing a
  // label. Only offered while the key is still the one derived from the old name
  // — a hand-picked key was a decision, and re-asking on every rename is nagging.
  const handleCommitName = React.useCallback(
    (text: string) => {
      if (!project) return;
      const next = text.trim();
      if (!next || next === project.name) return;

      const resetNameField = () => setNameFieldRevision((revision) => revision + 1);
      const commitName = (key?: string) => {
        const data: UpdateProject = key ? { name: next, key } : { name: next };
        setProject({ ...project, ...data } as Project);
        updateProject.mutate(
          { id: project.id, data },
          {
            onSuccess: (updated) => setProject(updated),
            onError: (err: Error) => {
              setProject(project);
              resetNameField();
              Alert.alert('Could not rename project', err.message);
            },
          }
        );
      };

      const suggested =
        project.userAccess === 'owner' && project.key === deriveProjectKey(project.name)
          ? deriveProjectKey(next)
          : null;
      if (!suggested || suggested === project.key) {
        commitName();
        return;
      }

      // Wait for a choice before saving either field so Cancel aborts the whole rename.
      Alert.alert(
        `Rename ${project.key} to ${suggested}?`,
        `Tasks would read ${suggested}-1, ${suggested}-2, and so on. The numbers stay where they are, and ${project.key} keeps working for anything already written down.`,
        [
          { text: 'Cancel', style: 'cancel', onPress: resetNameField },
          { text: `Keep ${project.key}`, onPress: () => commitName() },
          { text: `Use ${suggested}`, onPress: () => commitName(suggested) },
        ]
      );
    },
    [project, setProject, updateProject]
  );

  const selectedColor = (project?.color ?? '').toUpperCase();

  // A circular Liquid Glass icon button (close).
  const circleGlass = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
  ];

  // Blue-tinted interactive-glass "save" circle. Use interactive glass (not a flat
  // background fill or a *Prominent style) so it keeps the Liquid Glass press spring and
  // fills the circle edge-to-edge — see GlobalTaskSheet's circleBlue for the full why.
  const circleBlue = [
    buttonStyle('plain'),
    frame({ width: 40, height: 40 }),
    glassEffect({
      glass: { variant: 'regular', interactive: true, tint: ICON_BLUE },
      shape: 'circle',
    }),
  ];

  return (
    <Host style={{ position: 'absolute' }} pointerEvents="none" colorScheme={scheme}>
      <BottomSheet
        isPresented={isPresented}
        onIsPresentedChange={(presented) => {
          if (!presented) closeSheet();
        }}
        onDismiss={onDismissed}>
        <Group
          modifiers={[
            frame({ maxWidth: Infinity, maxHeight: Infinity, alignment: 'topLeading' }),
            padding({ top: 28, leading: 8, trailing: 8 }),
            presentationDetents(['medium', 'large']),
            presentationDragIndicator('visible'),
          ]}>
          <VStack spacing={12}>
            {/* Top bar: Done while editing, else close */}
            <HStack spacing={8} modifiers={[padding({ horizontal: 6 })]}>
              <Spacer />
              {isEditingText ? (
                // Solid blue circle with a white tick — a clear "save" affordance.
                <Button onPress={() => blurFieldRef.current?.()} modifiers={circleBlue}>
                  <Image systemName="checkmark" size={18} color="#FFFFFF" />
                </Button>
              ) : (
                <Button onPress={closeSheet} modifiers={circleGlass}>
                  <Image systemName="xmark" size={18} />
                </Button>
              )}
            </HStack>

            {project ? (
              <EditableField
                key={`pname-${project.id}-${nameFieldRevision}`}
                value={project.name}
                onCommit={handleCommitName}
                onFocusEnter={handleFieldFocus}
                onFocusLeave={handleFieldBlur}
                modifiers={[
                  textFieldStyle('plain'),
                  font({ size: 22, weight: 'semibold' }),
                  padding({ leading: 16, trailing: 16 }),
                ]}
              />
            ) : null}

            {project ? (
              <List
                modifiers={[listStyle('insetGrouped'), scrollDismissesKeyboard('interactively')]}>
                <EditableField
                  key={`pdesc-${project.id}`}
                  value={project.description ?? ''}
                  onCommit={(t) => handleUpdateField({ description: t })}
                  onFocusEnter={handleFieldFocus}
                  onFocusLeave={handleFieldBlur}
                  allowEmpty
                  multiline
                  placeholder="Description…"
                  modifiers={[textFieldStyle('plain')]}
                />

                {/* Color — preset swatches + the native system picker for custom */}
                <Section>
                  <Grid
                    horizontalSpacing={12}
                    verticalSpacing={12}
                    modifiers={[padding({ vertical: 6 })]}>
                    <Grid.Row>
                      {PRESET_COLORS.slice(0, 6).map((c) => (
                        <ColorSwatch
                          key={c}
                          color={c}
                          selected={selectedColor === c}
                          onPress={() => {
                            if (selectedColor !== c) handleUpdateField({ color: c });
                          }}
                        />
                      ))}
                    </Grid.Row>
                    <Grid.Row>
                      {PRESET_COLORS.slice(6).map((c) => (
                        <ColorSwatch
                          key={c}
                          color={c}
                          selected={selectedColor === c}
                          onPress={() => {
                            if (selectedColor !== c) handleUpdateField({ color: c });
                          }}
                        />
                      ))}
                    </Grid.Row>
                  </Grid>

                  <HStack spacing={8}>
                    <Image
                      systemName="paintpalette"
                      size={ICON_SIZE}
                      color={ICON_BLUE}
                      modifiers={[frame({ width: ICON_COL })]}
                    />
                    <Text>Custom</Text>
                    <Spacer />
                    <ColorPicker
                      selection={project.color}
                      supportsOpacity={false}
                      onSelectionChange={(hex) => handleUpdateField({ color: normalizeHex(hex) })}
                      modifiers={[labelsHidden()]}
                    />
                  </HStack>
                </Section>

                {/* The key. Owner-only and separate from the name on purpose: the
                    name is a label and changes freely, the key is an identifier
                    people have already written into commits and messages. Renaming
                    it keeps the old one working (the server retires it rather than
                    dropping it) and never renumbers the tasks — POLA-12 and REWI-12
                    are the same task. */}
                {project.userAccess === 'owner' && project.key ? (
                  <Section
                    footer={
                      <Text>
                        {project.previousKeys?.length
                          ? `Tasks are ${project.key}-1, ${project.key}-2, and so on. Also answers to ${project.previousKeys.join(', ')}.`
                          : `Tasks are ${project.key}-1, ${project.key}-2, and so on.`}
                      </Text>
                    }>
                    <HStack spacing={8}>
                      <Image
                        systemName="number"
                        size={ICON_SIZE}
                        color={ICON_BLUE}
                        modifiers={[frame({ width: ICON_COL })]}
                      />
                      <Text>Key</Text>
                      <Spacer />
                      <EditableField
                        key={`pkey-${project.id}-${project.key}`}
                        value={project.key}
                        onCommit={handleCommitKey}
                        onFocusEnter={handleFieldFocus}
                        onFocusLeave={handleFieldBlur}
                        modifiers={[
                          textFieldStyle('plain'),
                          multilineTextAlignment('trailing'),
                          foregroundStyle(MUTED_LABEL),
                        ]}
                      />
                    </HStack>
                  </Section>
                ) : null}

                {/* Which namespace it lives in. Only shown once you're in an
                    organization — for everyone else there is exactly one place a
                    project can be, and a picker with one option is noise.
                    Moving is a handover: the org's admins can then administer it,
                    and it stays there if you leave. */}
                {project.userAccess === 'owner' && orgs.length > 0 ? (
                  <Section
                    footer={
                      <Text>
                        {project.organizationId
                          ? 'Everyone in the organization can see and work on this.'
                          : 'Only you and anyone you share it with can see this.'}
                      </Text>
                    }>
                    <HStack spacing={8}>
                      <Image
                        systemName="building.2"
                        size={ICON_SIZE}
                        color={ICON_BLUE}
                        modifiers={[frame({ width: ICON_COL })]}
                      />
                      <Text>Owner</Text>
                      <Spacer />
                      <Picker
                        selection={project.organizationId ?? PERSONAL}
                        onSelectionChange={(v) => {
                          const organizationId = v === PERSONAL ? null : (v as string);
                          if (organizationId !== project.organizationId) {
                            handleUpdateField({ organizationId });
                          }
                        }}
                        modifiers={[pickerStyle('menu')]}>
                        <Text modifiers={[tag(PERSONAL)]}>Personal</Text>
                        {orgs.map((o) => (
                          <Text key={o.id} modifiers={[tag(o.id)]}>
                            {o.name}
                          </Text>
                        ))}
                      </Picker>
                    </HStack>
                  </Section>
                ) : null}

                {/* Sharing — owner-only (visibility + invite + member roster) */}
                {project.userAccess === 'owner' ? (
                  <ProjectShareSection project={project} />
                ) : null}

                {/* Destructive delete — its own card, centered red text */}
                <Section>
                  <HStack
                    modifiers={[contentShape(shapes.rectangle()), onTapGesture(handleDelete)]}>
                    <Spacer />
                    <Text modifiers={[foregroundStyle(DESTRUCTIVE_RED)]}>Delete Project</Text>
                    <Spacer />
                  </HStack>
                </Section>
              </List>
            ) : null}
          </VStack>
        </Group>
      </BottomSheet>
    </Host>
  );
}
