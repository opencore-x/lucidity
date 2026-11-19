import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import { View, ActivityIndicator, Alert } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  VStack,
  HStack,
  Image,
  Spacer,
  Button,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  frame,
  foregroundStyle,
  font,
  contentShape,
  shapes,
  onTapGesture,
  lineLimit,
  padding,
  buttonStyle,
  multilineTextAlignment,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { normalizeHandle } from '@lucidity/shared';
import { useMe } from '@/hooks/useMe';
import { useSignOut } from '@/hooks/useSignOut';
import {
  useHandleLookup,
  useConnections,
  usePendingRequests,
  useOutgoingRequests,
  useRequestConnection,
  useAcceptConnection,
  useRemoveConnection,
  useSharedProjects,
} from '@/hooks/useConnections';
import { useOpenConversation } from '@/hooks/useConversations';
import { Monogram } from '@/components/native/Monogram';
import { OrgRoleChip } from '@/components/native/OrgChips';
import { useUserOrganizations } from '@/hooks/useOrganizations';
import type { ConnectionWithUser, ProjectAccess } from '@lucidity/shared';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';

/** How the viewer's own access reads in a row. Never the other person's — the endpoint
 *  answers with yours on purpose. */
const ACCESS_LABEL: Record<ProjectAccess, string> = {
  owner: 'Owner',
  edit: 'Can edit',
  view: 'Can view',
};

/**
 * The relationship between the viewer and the profile they're looking at, which is what
 * decides the primary action. Derived from the three connection lists rather than a
 * dedicated endpoint — they're already loaded for the Chat tab, so this costs nothing
 * and can't disagree with what those screens show.
 */
type Relationship =
  | { kind: 'self' }
  | { kind: 'connected'; connectionId: string }
  | { kind: 'incoming'; connectionId: string }
  | { kind: 'outgoing'; connectionId: string }
  | { kind: 'none' };

/** A single primary action, styled as a full-width row. Deliberately one action rather
 *  than a row of buttons: at any moment exactly one thing is the sensible next step, and
 *  offering several makes the user work out which. */
function ActionRow({
  label,
  color,
  onPress,
  busy,
}: {
  label: string;
  color: string;
  onPress?: () => void;
  busy?: boolean;
}) {
  return (
    <HStack
      spacing={8}
      modifiers={[
        ...(onPress && !busy
          ? [contentShape(shapes.rectangle()), onTapGesture(onPress)]
          : []),
        padding({ vertical: 4 }),
      ]}>
      <UIText
        modifiers={[
          foregroundStyle(onPress && !busy ? color : MUTED),
          font({ size: 16, weight: 'semibold' }),
          frame({ maxWidth: Infinity, alignment: 'center' }),
        ]}>
        {label}
      </UIText>
    </HStack>
  );
}

/** A grouped-list nav row: label, chevron, whole row tappable. Matches the Settings
 *  idiom so "Edit Profile" reads as a place rather than as another action button.
 *  `contentShape` is what makes "whole row" true — see the Settings NavRow. */
function NavRow({
  label,
  systemImage,
  accent,
  chevron,
  onPress,
}: {
  label: string;
  systemImage: React.ComponentProps<typeof Image>['systemName'];
  accent: string;
  chevron: string;
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress} modifiers={[buttonStyle('plain')]}>
      <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
        <Image
          systemName={systemImage}
          size={17}
          color={accent}
          modifiers={[frame({ width: 26, alignment: 'center' })]}
        />
        <UIText>{label}</UIText>
        <Spacer />
        <Image systemName="chevron.right" size={13} color={chevron} />
      </HStack>
    </Button>
  );
}

export default function ProfileScreen() {
  const { handle: rawHandle, userId } = useLocalSearchParams<{ handle: string; userId?: string }>();
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();

  // Normalise with the same helper the server uses, so a link carrying "@Ankit" resolves
  // to the same profile as "ankit" instead of 404ing on case.
  const handle = normalizeHandle(rawHandle ?? '');

  const me = useMe();
  const lookup = useHandleLookup(handle || null, userId);
  const accepted = useConnections();
  const pending = usePendingRequests();
  const outgoing = useOutgoingRequests();

  const request = useRequestConnection();
  const accept = useAcceptConnection();
  const remove = useRemoveConnection();
  const openConversation = useOpenConversation();

  const person = lookup.data;
  const { data: orgs = [] } = useUserOrganizations(person?.handle ?? undefined);

  // Pulled out of the memo so its deps are plain arrays. Referencing `accepted.data`
  // only inside a `typeof` annotation still counts as reading `accepted`, which the
  // exhaustive-deps rule flags.
  const acceptedRows = accepted.data;
  const pendingRows = pending.data;
  const outgoingRows = outgoing.data;
  const myId = me.data?.id;

  const relationship: Relationship = React.useMemo(() => {
    if (!person) return { kind: 'none' };
    if (myId === person.id) return { kind: 'self' };
    const inList = (rows: ConnectionWithUser[] | undefined) =>
      rows?.find((c) => c.user?.id === person.id);
    const a = inList(acceptedRows);
    if (a) return { kind: 'connected', connectionId: a.id };
    const i = inList(pendingRows);
    if (i) return { kind: 'incoming', connectionId: i.id };
    const o = inList(outgoingRows);
    if (o) return { kind: 'outgoing', connectionId: o.id };
    return { kind: 'none' };
  }, [person, myId, acceptedRows, pendingRows, outgoingRows]);

  // Hoisted to a plain binding rather than read as `person?.handle` inside each
  // callback: the React Compiler can't preserve the memoization when the dependency is
  // an optional member expression but the body dereferences it after a guard.
  const personHandle = person?.handle ?? null;
  const isSelf = relationship.kind === 'self';

  const signOut = useSignOut();
  const onSignOut = React.useCallback(() => {
    Alert.alert('Sign out?', undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Sign out', style: 'destructive', onPress: signOut },
    ]);
  }, [signOut]);

  // Skipped on your own profile: the server answers [] there, and asking anyway would
  // flash an empty section on the screen you look at most.
  const shared = useSharedProjects(personHandle, !isSelf);
  const sharedProjects = shared.data ?? [];

  // Only ever your own — the by-handle lookup deliberately withholds email, so this
  // can't leak: it comes from /users/me and is rendered only when you're looking at
  // yourself.
  const myEmail = isSelf ? (me.data?.email ?? null) : null;

  const onMessage = React.useCallback(() => {
    if (!personHandle) return;
    openConversation.mutate(personHandle, {
      onSuccess: (conversation) => router.push(`/chat/${conversation.id}`),
      onError: () => Alert.alert('Could not open that chat'),
    });
  }, [personHandle, openConversation, router]);

  const onConnect = React.useCallback(() => {
    if (!personHandle) return;
    request.mutate(personHandle, {
      onError: (err: unknown) =>
        Alert.alert(
          'Request not sent',
          err instanceof Error ? err.message : 'Please try again',
        ),
    });
  }, [personHandle, request]);

  const action = React.useMemo(() => {
    switch (relationship.kind) {
      case 'self':
        return null; // nothing to do to yourself
      case 'connected':
        return {
          label: 'Message',
          color: BLUE,
          onPress: onMessage,
          busy: openConversation.isPending,
        };
      case 'incoming':
        // They asked first. Accepting is the obvious move and it's also what makes
        // "Message" available, so this is the one action worth surfacing.
        return {
          label: 'Accept request',
          color: BLUE,
          onPress: () => accept.mutate(relationship.connectionId),
          busy: accept.isPending,
        };
      case 'outgoing':
        return {
          label: 'Request sent — tap to cancel',
          color: MUTED,
          onPress: () => remove.mutate(relationship.connectionId),
          busy: remove.isPending,
        };
      default:
        return {
          label: 'Connect',
          color: BLUE,
          onPress: onConnect,
          busy: request.isPending,
        };
    }
  }, [
    relationship,
    onMessage,
    onConnect,
    accept,
    remove,
    request.isPending,
    openConversation.isPending,
  ]);

  const notFound = !lookup.isLoading && !person;

  return (
    <>
      <Stack.Screen
        options={{ title: handle ? `@${handle}` : 'Profile', headerLargeTitle: false }}
      />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        {lookup.isLoading ? (
          <View style={[layout.flex1, { justifyContent: 'center' }]}>
            <ActivityIndicator />
          </View>
        ) : (
          <Host style={{ flex: 1 }} colorScheme={scheme}>
            <List modifiers={[listStyle('insetGrouped')]}>
              {notFound ? (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 56, horizontal: 24 }),
                    multilineTextAlignment('center'),
                  ]}>
                  {lookup.error ? lookup.error.message : `No one is using @${handle}`}
                </UIText>
              ) : (
                <>
                  {/* Identity block. A borderless section so the monogram and name read
                      as a header rather than as the first row of a form. */}
                  <Section>
                    <VStack
                      spacing={10}
                      modifiers={[
                        frame({ maxWidth: Infinity, alignment: 'center' }),
                        padding({ vertical: 20 }),
                      ]}>
                      <Monogram
                        name={person!.name}
                        handle={person!.handle}
                        avatarUrl={person!.avatarUrl}
                        size={86}
                      />
                      <UIText modifiers={[font({ size: 24, weight: 'bold' }), lineLimit(1)]}>
                        {person!.name}
                      </UIText>
                      <UIText
                        modifiers={[
                          font({ size: 16 }),
                          foregroundStyle(MUTED),
                          lineLimit(1),
                        ]}>
                        {`@${person!.handle}`}
                      </UIText>
                      {person!.bio ? (
                        <UIText
                          modifiers={[
                            font({ size: 15 }),
                            // Named on purpose: `undefined` here is flat black in RN,
                            // not the adaptive label colour, which is invisible in dark
                            // mode and perfect in light.
                            foregroundStyle(COLORS[scheme].foreground),
                            lineLimit(2),
                            // Centre the wrapped SECOND line too: frame alignment only
                            // centres the text block, not the lines inside it.
                            multilineTextAlignment('center'),
                            padding({ horizontal: 24 }),
                            frame({ maxWidth: Infinity, alignment: 'center' }),
                          ]}>
                          {person!.bio}
                        </UIText>
                      ) : null}
                      {relationship.kind === 'connected' ? (
                        <HStack spacing={5}>
                          <Image
                            systemName="checkmark.circle.fill"
                            size={13}
                            color={BLUE}
                          />
                          <UIText
                            modifiers={[font({ size: 13 }), foregroundStyle(BLUE)]}>
                            Connected
                          </UIText>
                        </HStack>
                      ) : null}
                    </VStack>
                  </Section>

                  {orgs.length > 0 ? (
                    <Section
                      title={isSelf ? 'Organizations' : 'Organizations in common'}
                      footer={
                        !isSelf ? (
                          <UIText>
                            {`@${person!.handle}'s roles in the organizations you both belong to.`}
                          </UIText>
                        ) : undefined
                      }>
                      {orgs.map((o) => (
                        <Button
                          key={o.id}
                          onPress={() => router.push(`/org/${o.handle}`)}
                          modifiers={[buttonStyle('plain')]}>
                          <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                            <Monogram
                              name={o.name}
                              handle={o.handle}
                              avatarUrl={o.avatarUrl}
                              size={28}
                            />
                            <UIText>{o.name}</UIText>
                            <Spacer />
                            <OrgRoleChip role={o.role} />
                          </HStack>
                        </Button>
                      ))}
                    </Section>
                  ) : null}

                  {!isSelf && person ? (
                    <Section>
                      <ActionRow label="Report profile" color={BLUE} onPress={() => openContentReport('profile', person.id)} />
                      <ActionRow label="Messaging safety" color={BLUE} onPress={() => router.push({ pathname: '/messaging-safety', params: { userId: person.id, handle: person.handle ?? '' } })} />
                    </Section>
                  ) : null}
                  {action ? (
                    <Section>
                      <ActionRow {...action} />
                    </Section>
                  ) : null}

                  {/* Your own profile. It used to say "This is you" — accurate and
                      useless. What you actually want here is to change what everyone
                      else just read, and your email, which is the one thing on this
                      screen nobody else can see. */}
                  {isSelf ? (
                    <>
                      <Section>
                        <NavRow
                          label="Edit Profile"
                          systemImage="pencil"
                          accent={BLUE}
                          chevron={scheme === 'dark' ? '#5B5B5F' : '#C7C7CC'}
                          onPress={() => router.push('/profile/edit')}
                        />
                      </Section>
                      {myEmail ? (
                        <Section
                          footer={
                            <UIText>
                              Only you can see your email. Everyone else sees your name,
                              @handle and bio.
                            </UIText>
                          }>
                          <HStack spacing={12}>
                            <UIText modifiers={[foregroundStyle(MUTED)]}>Email</UIText>
                            <Spacer />
                            <UIText modifiers={[foregroundStyle(MUTED), lineLimit(1)]}>
                              {myEmail}
                            </UIText>
                          </HStack>
                        </Section>
                      ) : null}
                      <Section>
                        <NavRow
                          label="Blocked people"
                          systemImage="hand.raised"
                          accent={BLUE}
                          chevron={scheme === 'dark' ? '#5B5B5F' : '#C7C7CC'}
                          onPress={() => router.push('/messaging-safety')}
                        />
                      </Section>
                      {/* Deleting sits in the footer as plain small text on purpose: it has
                          to be findable, and it should never be the thing a thumb lands on. */}
                      <Section
                        footer={
                          <Button
                            onPress={() => router.push('/account/delete')}
                            modifiers={[buttonStyle('plain')]}>
                            <UIText
                              modifiers={[
                                font({ size: 13 }),
                                foregroundStyle(MUTED),
                                frame({ maxWidth: Infinity, alignment: 'center' }),
                                padding({ top: 12 }),
                                contentShape(shapes.rectangle()),
                              ]}>
                              Delete account
                            </UIText>
                          </Button>
                        }>
                        <ActionRow label="Sign out" color="#FF453A" onPress={onSignOut} />
                      </Section>
                    </>
                  ) : null}

                  {/* Shared with you — the only place the social layer reaches back into
                      the work. Hidden rather than shown empty: "no projects in common"
                      is a fact nobody needs stated. */}
                  {sharedProjects.length > 0 ? (
                    <Section title="Shared with you">
                      {sharedProjects.map((p) => (
                        <HStack
                          key={p.id}
                          spacing={12}
                          modifiers={[
                            contentShape(shapes.rectangle()),
                            onTapGesture(() => router.push(`/project/${p.id}`)),
                          ]}>
                          <Image
                            key={p.color ?? 'none'}
                            systemName="circle.fill"
                            size={12}
                            color={p.color ?? MUTED}
                          />
                          <UIText modifiers={[lineLimit(1)]}>{p.name}</UIText>
                          <Spacer />
                          <UIText
                            modifiers={[font({ size: 14 }), foregroundStyle(MUTED)]}>
                            {ACCESS_LABEL[p.access]}
                          </UIText>
                        </HStack>
                      ))}
                    </Section>
                  ) : null}

                  {relationship.kind === 'connected' ? (
                    <Section>
                      <ActionRow
                        label="Remove connection"
                        color="#FF453A"
                        onPress={() =>
                          Alert.alert(
                            `Remove @${person!.handle}?`,
                            'You will not be able to message each other until you connect again.',
                            [
                              { text: 'Cancel', style: 'cancel' },
                              {
                                text: 'Remove',
                                style: 'destructive',
                                onPress: () =>
                                  remove.mutate(relationship.connectionId),
                              },
                            ],
                          )
                        }
                      />
                    </Section>
                  ) : null}
                </>
              )}
            </List>
          </Host>
        )}
      </View>
    </>
  );
}
