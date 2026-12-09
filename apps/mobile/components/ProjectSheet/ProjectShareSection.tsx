import * as React from 'react';
import {
  Section,
  Picker,
  HStack,
  VStack,
  Spacer,
  Text,
  Image,
} from '@expo/ui/swift-ui';
import {
  tag,
  pickerStyle,
  foregroundStyle,
  font,
  frame,
  contentShape,
  shapes,
  onTapGesture,
} from '@/lib/ui/modifiers';
import { Alert } from 'react-native';
import * as Clipboard from 'expo-clipboard';
import { EditableField } from '@/components/native/EditableField';
import { Monogram } from '@/components/native/Monogram';
import {
  useProjectMembers,
  useInviteMember,
  useUpdateMemberAccess,
  useRemoveMember,
  useSetProjectVisibility,
} from '@/hooks/useProjectMembers';
import type { Project, ProjectVisibility, MemberAccess } from '@lucidity/shared';

const SECONDARY = '#8E8E93';
const DESTRUCTIVE_RED = '#FF3B30';
const ICON_BLUE = '#0A84FF';

// Public projects are readable by anyone at this URL (logged-out, read-only).
const PUBLIC_LINK_BASE = 'https://lucidity.build/p';

/**
 * Who can see the project, in words, matching `decideProjectAccess` on the server:
 * invited people can read it whatever the visibility says, and an organization's
 * members (guests aside) already can. `memberCount` is undefined until the list has
 * loaded, so "only you" is never claimed on a guess.
 */
function visibilityFooter(
  choice: 'private' | 'public',
  inOrganization: boolean,
  memberCount: number | undefined,
): string {
  if (choice === 'public') return 'Anyone with the link can view this project.';
  if (inOrganization) {
    return 'Organization members (not guests) and anyone listed under People can see this project.';
  }
  return memberCount === 0
    ? 'Only you can see this project.'
    : 'Only you and the people listed under People can see this project.';
}

/**
 * Owner-only sharing controls folded into the project editor (task #230): a
 * visibility picker, an invite-by-email row, and the member roster with a
 * per-member view/edit picker and remove. Collaborators never see this — the
 * whole section is gated on `project.userAccess === 'owner'`.
 */
export function ProjectShareSection({ project }: { project: Project }) {
  const projectId = project.id;
  // `shared` is still stored on some projects. It grants nothing beyond `private`, so
  // it isn't offered as a choice and reads as private.
  const visibility = project.visibility === 'public' ? 'public' : 'private';

  const { data: memberList } = useProjectMembers(projectId);
  const members = memberList ?? [];
  const setVisibility = useSetProjectVisibility(projectId);
  const invite = useInviteMember(projectId);
  const updateAccess = useUpdateMemberAccess(projectId);
  const removeMember = useRemoveMember(projectId);

  // Bumping the key remounts the invite field, clearing it after a successful invite.
  const [inviteKey, setInviteKey] = React.useState(0);
  const [inviteAccess, setInviteAccess] = React.useState<MemberAccess>('edit');

  const handleInvite = React.useCallback(
    (identifier: string) => {
      const trimmed = identifier.trim();
      if (!trimmed) return;
      // One field, either kind of identifier. Classified server-side with the same shared
      // helper, so the error the user sees matches the rule actually applied.
      invite.mutate(
        { identifier: trimmed, access: inviteAccess },
        {
          onSuccess: () => setInviteKey((k) => k + 1),
          onError: (err) => {
            const message =
              err instanceof Error ? err.message : 'Could not invite that user.';
            Alert.alert('Invite failed', message);
            setInviteKey((k) => k + 1);
          },
        }
      );
    },
    [invite, inviteAccess]
  );

  const handleCopyLink = React.useCallback(async () => {
    const url = `${PUBLIC_LINK_BASE}/${projectId}`;
    await Clipboard.setStringAsync(url);
    Alert.alert('Link copied', 'Anyone with this link can view the project (read-only).');
  }, [projectId]);

  const handleRemove = React.useCallback(
    (userId: string, name: string) => {
      Alert.alert('Remove collaborator', `Remove ${name} from this project?`, [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Remove',
          style: 'destructive',
          onPress: () => removeMember.mutate(userId),
        },
      ]);
    },
    [removeMember]
  );

  return (
    <>
      <Section
        title="Sharing"
        footer={
          <Text>
            {visibilityFooter(visibility, Boolean(project.organizationId), memberList?.length)}
          </Text>
        }>
        <Picker
          selection={visibility}
          onSelectionChange={(v) => setVisibility.mutate(v as ProjectVisibility)}
          modifiers={[pickerStyle('segmented')]}>
          <Text modifiers={[tag('private')]}>Private</Text>
          <Text modifiers={[tag('public')]}>Public</Text>
        </Picker>

        {visibility === 'public' ? (
          <HStack
            spacing={12}
            modifiers={[contentShape(shapes.rectangle()), onTapGesture(handleCopyLink)]}>
            <Image systemName="link" size={20} color={ICON_BLUE} modifiers={[frame({ width: 28 })]} />
            <Text modifiers={[foregroundStyle(ICON_BLUE)]}>Copy public link</Text>
            <Spacer />
          </HStack>
        ) : null}
      </Section>

      <Section
        title="People"
        footer={
          <Text>
            {project.organizationId
              ? 'For guests and people outside the organization. Other members already have access.'
              : 'Invite an existing Lucidity user by their @handle or email.'}
          </Text>
        }>
        <Picker
          selection={inviteAccess}
          onSelectionChange={(v) => setInviteAccess(v as MemberAccess)}
          modifiers={[pickerStyle('segmented')]}>
          <Text modifiers={[tag('view')]}>Can view</Text>
          <Text modifiers={[tag('edit')]}>Can edit</Text>
        </Picker>

        <EditableField
          key={`invite-${inviteKey}`}
          value=""
          allowEmpty
          placeholder="Invite by @handle or email…"
          onCommit={handleInvite}
        />

        {members.map((m) => (
          <HStack key={m.userId} spacing={10}>
            <Monogram
              name={m.name}
              handle={m.handle}
              avatarUrl={m.avatarUrl}
              size={28}
            />
            <VStack alignment="leading" spacing={1}>
              <Text>{m.name}</Text>
              {/* Handle only. It's how you'd address or invite them elsewhere, and the
                  roster no longer carries email — showing a collaborator's address to
                  every other member is more than this needs. Anyone who hasn't claimed
                  a handle just shows as their name. */}
              {m.handle ? (
                <Text modifiers={[font({ size: 13 }), foregroundStyle(SECONDARY)]}>
                  {`@${m.handle}`}
                </Text>
              ) : null}
            </VStack>
            <Spacer />
            <Picker
              selection={m.access}
              onSelectionChange={(v) =>
                updateAccess.mutate({ userId: m.userId, access: v as MemberAccess })
              }
              modifiers={[pickerStyle('menu')]}>
              <Text modifiers={[tag('view')]}>Can view</Text>
              <Text modifiers={[tag('edit')]}>Can edit</Text>
            </Picker>
            <Image
              systemName="minus.circle.fill"
              size={22}
              color={DESTRUCTIVE_RED}
              modifiers={[
                frame({ width: 30 }),
                contentShape(shapes.circle()),
                onTapGesture(() => handleRemove(m.userId, m.name)),
              ]}
            />
          </HStack>
        ))}
      </Section>
    </>
  );
}
