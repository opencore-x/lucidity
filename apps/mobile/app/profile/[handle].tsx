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
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { normalizeHandle } from '@lucidity/shared';
import { useMe } from '@/hooks/useMe';
import {
  useHandleLookup,
  useConnections,
  usePendingRequests,
  useOutgoingRequests,
  useRequestConnection,
  useAcceptConnection,
  useRemoveConnection,
} from '@/hooks/useConnections';
import { useOpenConversation } from '@/hooks/useConversations';
import { Monogram } from '@/components/native/Monogram';
import type { ConnectionWithUser } from '@lucidity/shared';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';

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

export default function ProfileScreen() {
  const { handle: rawHandle } = useLocalSearchParams<{ handle: string }>();
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();

  // Normalise with the same helper the server uses, so a link carrying "@Ankit" resolves
  // to the same profile as "ankit" instead of 404ing on case.
  const handle = normalizeHandle(rawHandle ?? '');

  const me = useMe();
  const lookup = useHandleLookup(handle || null);
  const accepted = useConnections();
  const pending = usePendingRequests();
  const outgoing = useOutgoingRequests();

  const request = useRequestConnection();
  const accept = useAcceptConnection();
  const remove = useRemoveConnection();
  const openConversation = useOpenConversation();

  const person = lookup.data;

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
                    padding({ vertical: 56 }),
                  ]}>
                  {`No one is using @${handle}`}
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

                  {action ? (
                    <Section>
                      <ActionRow {...action} />
                    </Section>
                  ) : (
                    <Section>
                      <UIText
                        modifiers={[
                          foregroundStyle(MUTED),
                          font({ size: 14 }),
                          frame({ maxWidth: Infinity, alignment: 'center' }),
                          padding({ vertical: 8 }),
                        ]}>
                        This is you
                      </UIText>
                    </Section>
                  )}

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
