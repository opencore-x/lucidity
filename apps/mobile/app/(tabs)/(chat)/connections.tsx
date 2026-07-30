import * as React from 'react';
import { View, Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Image,
  Button,
  TextField,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  refreshable,
  frame,
  foregroundStyle,
  font,
  contentShape,
  shapes,
  onTapGesture,
  lineLimit,
  padding,
  textFieldStyle,
  textInputAutocapitalization,
  autocorrectionDisabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import {
  useConnections,
  usePendingRequests,
  useOutgoingRequests,
  useRequestConnection,
  useAcceptConnection,
  useDeclineConnection,
  useRemoveConnection,
} from '@/hooks/useConnections';
import { useOpenConversation } from '@/hooks/useConversations';
import type { ConnectionWithUser } from '@lucidity/shared';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';
const RED = '#FF453A';

function PersonRow({
  connection,
  trailing,
  onPress,
  onViewProfile,
}: {
  connection: ConnectionWithUser;
  trailing?: React.ReactNode;
  onPress?: () => void;
  /** Tapping the avatar or the @handle opens the profile, while tapping the rest of the
   *  row does the row's main action. Keeps "look at who this is" reachable without
   *  turning every row into a menu. */
  onViewProfile?: () => void;
}) {
  const handle = connection.user?.handle
    ? `@${connection.user.handle}`
    : (connection.user?.name ?? 'Unknown');
  return (
    <HStack
      spacing={12}
      modifiers={
        onPress ? [contentShape(shapes.rectangle()), onTapGesture(onPress)] : []
      }>
      <Image
        systemName="person.crop.circle.fill"
        size={30}
        color={MUTED}
        modifiers={
          onViewProfile
            ? [contentShape(shapes.rectangle()), onTapGesture(onViewProfile)]
            : []
        }
      />
      <VStack spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <UIText
          modifiers={[
            lineLimit(1),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
            ...(onViewProfile
              ? [contentShape(shapes.rectangle()), onTapGesture(onViewProfile)]
              : []),
          ]}>
          {handle}
        </UIText>
        {connection.user?.name ? (
          <UIText
            modifiers={[
              font({ size: 13 }),
              foregroundStyle(MUTED),
              lineLimit(1),
              frame({ maxWidth: Infinity, alignment: 'leading' }),
            ]}>
            {connection.user.name}
          </UIText>
        ) : null}
      </VStack>
      {trailing}
    </HStack>
  );
}

export default function ConnectionsScreen() {
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();

  const accepted = useConnections();
  const pending = usePendingRequests();
  const outgoing = useOutgoingRequests();

  const request = useRequestConnection();
  const accept = useAcceptConnection();
  const decline = useDeclineConnection();
  const remove = useRemoveConnection();
  const openConversation = useOpenConversation();

  const [handleDraft, setHandleDraft] = React.useState('');

  const onRefresh = React.useCallback(async () => {
    await Promise.all([accepted.refetch(), pending.refetch(), outgoing.refetch()]);
  }, [accepted, pending, outgoing]);

  const onSendRequest = React.useCallback(() => {
    const handle = handleDraft.trim().replace(/^@+/, '');
    if (handle.length < 3) return;
    setHandleDraft('');
    request.mutate(handle, {
      // The API distinguishes these cases and the messages are the useful part —
      // "already connected" and "no such handle" want different next actions from
      // the user, so surfacing the server's text beats a generic failure.
      onError: (err: unknown) => {
        const message =
          err instanceof Error ? err.message : 'Could not send that request';
        Alert.alert('Request not sent', message);
      },
    });
  }, [handleDraft, request]);

  const viewProfile = React.useCallback(
    (connection: ConnectionWithUser) => {
      if (connection.user?.handle) router.push(`/profile/${connection.user.handle}`);
    },
    [router],
  );

  const onOpenChat = React.useCallback(
    (connection: ConnectionWithUser) => {
      const handle = connection.user?.handle;
      if (!handle) return;
      openConversation.mutate(handle, {
        onSuccess: (conversation) => router.push(`/chat/${conversation.id}`),
        onError: () => Alert.alert('Could not open that chat'),
      });
    },
    [openConversation, router],
  );

  const onRemove = React.useCallback(
    (connection: ConnectionWithUser) => {
      const handle = connection.user?.handle ?? 'this person';
      Alert.alert(
        `Remove @${handle}?`,
        'You will not be able to message each other until you connect again.',
        [
          { text: 'Cancel', style: 'cancel' },
          {
            text: 'Remove',
            style: 'destructive',
            onPress: () => remove.mutate(connection.id),
          },
        ],
      );
    },
    [remove],
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Connections', headerLargeTitle: false }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List modifiers={[listStyle('insetGrouped'), refreshable(onRefresh)]}>
            <Section title="Add by handle">
              <HStack spacing={8}>
                <TextField
                  placeholder="@handle"
                  onTextChange={setHandleDraft}
                  modifiers={[
                    textFieldStyle('plain'),
                    textInputAutocapitalization('never'),
                    autocorrectionDisabled(true),
                    frame({ maxWidth: Infinity }),
                  ]}
                />
                <Button label="Send" onPress={onSendRequest} />
              </HStack>
            </Section>

            {(pending.data ?? []).length > 0 ? (
              <Section title="Requests">
                {(pending.data ?? []).map((c) => (
                  <PersonRow
                    key={c.id}
                    connection={c}
                    onViewProfile={() => viewProfile(c)}
                    trailing={
                      <HStack spacing={12}>
                        <UIText
                          modifiers={[
                            foregroundStyle(BLUE),
                            contentShape(shapes.rectangle()),
                            onTapGesture(() => accept.mutate(c.id)),
                          ]}>
                          Accept
                        </UIText>
                        <UIText
                          modifiers={[
                            foregroundStyle(RED),
                            contentShape(shapes.rectangle()),
                            onTapGesture(() => decline.mutate(c.id)),
                          ]}>
                          Decline
                        </UIText>
                      </HStack>
                    }
                  />
                ))}
              </Section>
            ) : null}

            {(outgoing.data ?? []).length > 0 ? (
              <Section title="Sent">
                {(outgoing.data ?? []).map((c) => (
                  <PersonRow
                    key={c.id}
                    connection={c}
                    onViewProfile={() => viewProfile(c)}
                    trailing={
                      <UIText
                        modifiers={[
                          foregroundStyle(MUTED),
                          font({ size: 14 }),
                          contentShape(shapes.rectangle()),
                          onTapGesture(() => remove.mutate(c.id)),
                        ]}>
                        Cancel
                      </UIText>
                    }
                  />
                ))}
              </Section>
            ) : null}

            <Section title="Connections">
              {(accepted.data ?? []).length > 0 ? (
                (accepted.data ?? []).map((c) => (
                  <PersonRow
                    key={c.id}
                    connection={c}
                    onPress={() => onOpenChat(c)}
                    onViewProfile={() => viewProfile(c)}
                    trailing={
                      <UIText
                        modifiers={[
                          foregroundStyle(MUTED),
                          font({ size: 13 }),
                          contentShape(shapes.rectangle()),
                          onTapGesture(() => onRemove(c)),
                        ]}>
                        Remove
                      </UIText>
                    }
                  />
                ))
              ) : (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 32 }),
                  ]}>
                  No connections yet
                </UIText>
              )}
            </Section>
          </List>
        </Host>
      </View>
    </>
  );
}
