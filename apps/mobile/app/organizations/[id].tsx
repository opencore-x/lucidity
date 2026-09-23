import * as React from 'react';
import { Alert, Share } from 'react-native';
import { Stack, useLocalSearchParams } from 'expo-router';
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
  Picker,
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
  pickerStyle,
  tag,
  refreshable,
  textFieldStyle,
  textInputAutocapitalization,
  autocorrectionDisabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { Monogram } from '@/components/native/Monogram';
import { EditableField } from '@/components/native/EditableField';
import {
  useOrganization,
  useOrganizationMembers,
  useMembershipRequests,
  useDecideMembershipRequest,
  useInviteToOrganization,
  useSetOrganizationRole,
  useSuspendMember,
  useResetInviteLink,
  useUpdateOrganization,
} from '@/hooks/useOrganizations';
import { useMyUserId } from '@/hooks/useMe';
import { ORG_ROLE_VALUES, type OrgRole, type UpdateOrganization } from '@lucidity/shared';

const MUTED = '#8E8E93';

const ROLE_LABEL: Record<OrgRole, string> = {
  owner: 'Owner',
  admin: 'Admin',
  member: 'Member',
  guest: 'Guest',
};

/**
 * An organization: who's in it, who's asking, and how people get in.
 *
 * Admin controls only render for admins and owners — a plain member sees the
 * roster and nothing else, which is the same shape the project share sheet uses.
 */
export default function OrganizationScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const accent = scheme === 'dark' ? '#0A84FF' : '#007AFF';

  const myUserId = useMyUserId();
  const { data: org, refetch: refetchOrg } = useOrganization(id);
  const { data: members = [], refetch: refetchMembers } = useOrganizationMembers(id);
  const { data: requests = [], refetch: refetchRequests } = useMembershipRequests(
    // Only admins may read the queue; asking as a member would 403 on every render.
    org?.viewerRole === 'owner' || org?.viewerRole === 'admin' ? id : undefined
  );

  const decide = useDecideMembershipRequest(id);
  const invite = useInviteToOrganization(id);
  const setRole = useSetOrganizationRole(id);
  const suspend = useSuspendMember(id);
  const resetLink = useResetInviteLink(id);
  const updateOrg = useUpdateOrganization(id);

  const [identifier, setIdentifier] = React.useState('');
  const [roleEdits, setRoleEdits] = React.useState<Record<string, OrgRole>>({});

  // Every identity field goes through here so a rejected handle (taken, reserved,
  // malformed) says so rather than silently reverting the field.
  const commitUpdate = React.useCallback(
    (data: UpdateOrganization) =>
      updateOrg.mutate(data, {
        onError: (e: unknown) =>
          Alert.alert('Could not save', (e as Error)?.message ?? 'Try again'),
      }),
    [updateOrg]
  );

  const isAdmin = org?.viewerRole === 'owner' || org?.viewerRole === 'admin';
  const isOwner = org?.viewerRole === 'owner';

  const clearRoleEdit = (userId: string) =>
    setRoleEdits((edits) => {
      const next = { ...edits };
      delete next[userId];
      return next;
    });

  const handleRoleChange = (userId: string, name: string, current: OrgRole, next: unknown) => {
    if (!ORG_ROLE_VALUES.includes(next as OrgRole) || next === current) return;
    const role = next as OrgRole;
    Alert.alert(
      `Change ${name}'s role?`,
      role === 'owner'
        ? `Make ${name} an owner of ${org?.name}? They will be able to manage this organization's settings and members.`
        : `Set their role in ${org?.name} to ${ROLE_LABEL[role]}?`,
      [
        { text: 'Cancel', style: 'cancel', onPress: () => clearRoleEdit(userId) },
        {
          text: `Make ${ROLE_LABEL[role]}`,
          onPress: () =>
            setRole.mutate(
              { userId, role },
              {
                onSuccess: () => clearRoleEdit(userId),
                onError: (e) => {
                  clearRoleEdit(userId);
                  Alert.alert('Could not change role', e.message);
                },
              }
            ),
        },
      ]
    );
  };

  const onRefresh = React.useCallback(async () => {
    await Promise.all([refetchOrg(), refetchMembers(), refetchRequests()]);
  }, [refetchOrg, refetchMembers, refetchRequests]);

  const handleInvite = React.useCallback(() => {
    const trimmed = identifier.trim();
    if (!trimmed) return;
    invite.mutate(
      { identifier: trimmed, role: 'member' },
      {
        onSuccess: () => setIdentifier(''),
        onError: (e: unknown) =>
          Alert.alert('Could not add them', (e as Error)?.message ?? 'Try again'),
      }
    );
  }, [identifier, invite]);

  // The link is the route that works for someone whose email isn't on the
  // company domain, so it wants to be shareable rather than merely visible.
  const handleShareLink = React.useCallback(() => {
    if (!org?.inviteToken) return;
    Share.share({
      message: `Join ${org.name} on Lucidity: https://lucidity.my/join/${org.inviteToken}`,
    });
  }, [org]);

  const handleResetLink = React.useCallback(() => {
    Alert.alert(
      'Reset invite link',
      'The current link stops working immediately. Anyone still holding it will need a new one.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Reset', style: 'destructive', onPress: () => resetLink.mutate() },
      ]
    );
  }, [resetLink]);

  /**
   * Suspend, with the reassignment step Slack and Linear both leave out — their
   * docs say outright there's no bulk reassign, so a departing person's work
   * stays assigned to a dead account forever.
   */
  const handleSuspend = React.useCallback(
    (userId: string, name: string) => {
      Alert.alert(
        `Suspend ${name}?`,
        'They lose access to this organization straight away. Their own account, inbox and journal are untouched, and this can be undone.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Suspend and unassign',
            style: 'destructive',
            onPress: () => suspend.mutate({ userId, reassignTo: null }),
          },
        ]
      );
    },
    [suspend]
  );

  if (!org) {
    return <Stack.Screen options={{ title: 'Organization' }} />;
  }

  return (
    <>
      <Stack.Screen options={{ title: org.name }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[listStyle('insetGrouped'), refreshable(onRefresh)]}>
          {isAdmin ? (
            <Section
              title="Identity"
              footer={
                <Text>
                  The handle is the organization&apos;s address — lucidity.my/
                  {org.handle} — and shares one namespace with people&apos;s handles, so no two can
                  be the same.
                </Text>
              }>
              <EditableField
                key={`name-${org.name}`}
                value={org.name}
                placeholder="Name"
                onCommit={(name) => {
                  const t = name.trim();
                  if (t && t !== org.name) commitUpdate({ name: t });
                }}
              />
              <EditableField
                key={`handle-${org.handle}`}
                value={org.handle}
                placeholder="handle"
                onCommit={(handle) => {
                  const t = handle.trim().replace(/^@+/, '');
                  if (t && t !== org.handle) commitUpdate({ handle: t });
                }}
              />
              <EditableField
                key={`desc-${org.description ?? ''}`}
                value={org.description ?? ''}
                allowEmpty
                multiline
                placeholder="What is this organization?"
                onCommit={(description) =>
                  commitUpdate({ description: description.trim() || null })
                }
              />
              <EditableField
                key={`avatar-${org.avatarUrl ?? ''}`}
                value={org.avatarUrl ?? ''}
                allowEmpty
                placeholder="Logo image URL"
                onCommit={(avatarUrl) => commitUpdate({ avatarUrl: avatarUrl.trim() || null })}
              />
            </Section>
          ) : null}

          {isAdmin && requests.length > 0 ? (
            <Section
              title={`Waiting to join (${requests.length})`}
              footer={
                <Text>
                  Someone who followed the invite link, or whose email matches a verified domain.
                </Text>
              }>
              {requests.map((r) => (
                <HStack key={r.userId} spacing={12}>
                  <Monogram name={r.name} handle={r.handle} avatarUrl={r.avatarUrl} size={28} />
                  <VStack alignment="leading" spacing={1}>
                    <Text>{r.name}</Text>
                    <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                      {r.handle ? `@${r.handle} · via ${r.source}` : `via ${r.source}`}
                    </Text>
                  </VStack>
                  <Spacer />
                  <Button
                    label="Approve"
                    onPress={() => decide.mutate({ userId: r.userId, approve: true })}
                  />
                  <Image
                    systemName="xmark.circle.fill"
                    size={20}
                    color={MUTED}
                    modifiers={[
                      contentShape(shapes.rectangle()),
                      frame({ width: 28, height: 28, alignment: 'center' }),
                    ]}
                    onPress={() => decide.mutate({ userId: r.userId, approve: false })}
                  />
                </HStack>
              ))}
            </Section>
          ) : null}

          {isAdmin ? (
            <Section
              title="Add someone"
              footer={
                <Text>
                  Works for anyone who already has a Lucidity account. Everyone else needs the
                  invite link below.
                </Text>
              }>
              <HStack spacing={8}>
                <TextField
                  placeholder="@handle or email"
                  onTextChange={setIdentifier}
                  modifiers={[
                    textFieldStyle('plain'),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(true),
                    frame({ maxWidth: Infinity }),
                  ]}
                />
                <Button label="Add" onPress={handleInvite} />
              </HStack>
            </Section>
          ) : null}

          <Section title={`People (${members.length})`}>
            {members.map((m) => (
              <HStack key={m.userId} spacing={12}>
                <Monogram name={m.name} handle={m.handle} avatarUrl={m.avatarUrl} size={28} />
                <VStack alignment="leading" spacing={1}>
                  <Text>{m.name}</Text>
                  {m.handle ? (
                    <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED)]}>
                      {m.suspendedAt ? `@${m.handle} · suspended` : `@${m.handle}`}
                    </Text>
                  ) : null}
                </VStack>
                <Spacer />
                {isAdmin && m.userId !== myUserId && (isOwner || m.role !== 'owner') ? (
                  <>
                    <Picker
                      selection={roleEdits[m.userId] ?? m.role}
                      onSelectionChange={(v) => {
                        // A native selection event only edits a draft. Changing
                        // access requires the explicit Save and confirmation.
                        if (ORG_ROLE_VALUES.includes(v as OrgRole)) {
                          setRoleEdits((edits) => ({ ...edits, [m.userId]: v as OrgRole }));
                        }
                      }}
                      modifiers={[pickerStyle('menu')]}>
                      {ORG_ROLE_VALUES.filter((role) => isOwner || role !== 'owner').map((role) => (
                        <Text key={role} modifiers={[tag(role)]}>
                          {ROLE_LABEL[role]}
                        </Text>
                      ))}
                    </Picker>
                    {roleEdits[m.userId] && roleEdits[m.userId] !== m.role ? (
                      <Button
                        label="Save"
                        onPress={() =>
                          handleRoleChange(m.userId, m.name, m.role, roleEdits[m.userId])
                        }
                      />
                    ) : null}
                    {!m.suspendedAt ? (
                      <Image
                        systemName="person.crop.circle.badge.minus"
                        size={20}
                        color={MUTED}
                        modifiers={[
                          contentShape(shapes.rectangle()),
                          frame({ width: 28, height: 28, alignment: 'center' }),
                        ]}
                        onPress={() => handleSuspend(m.userId, m.name)}
                      />
                    ) : null}
                  </>
                ) : (
                  <Text modifiers={[font({ size: 15 }), foregroundStyle(MUTED)]}>
                    {ROLE_LABEL[m.role]}
                  </Text>
                )}
              </HStack>
            ))}
          </Section>

          {isAdmin && org.inviteToken ? (
            <Section
              title="Invite link"
              footer={
                <Text>
                  Anyone with this link can ask to join, whatever their email address. Resetting it
                  is how you revoke it — there is no separate revoke.
                </Text>
              }>
              <Button onPress={handleShareLink} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName="square.and.arrow.up"
                    size={17}
                    color={accent}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <Text>Share link</Text>
                  <Spacer />
                </HStack>
              </Button>
              <Button onPress={handleResetLink} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName="arrow.triangle.2.circlepath"
                    size={17}
                    color={MUTED}
                    modifiers={[frame({ width: 26, alignment: 'center' })]}
                  />
                  <Text>Reset link</Text>
                  <Spacer />
                </HStack>
              </Button>
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
