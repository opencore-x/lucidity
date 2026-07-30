import * as React from 'react';
import { View, Alert } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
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
import { Monogram } from '@/components/native/Monogram';
import type { ConnectionWithUser } from '@lucidity/shared';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';
const RED = '#FF453A';

function PersonRow({
  connection,
  trailing,
  onPress,
}: {
  connection: ConnectionWithUser;
  trailing?: React.ReactNode;
  onPress?: () => void;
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
      <Monogram
        name={connection.user?.name}
        handle={connection.user?.handle}
        avatarUrl={connection.user?.avatarUrl}
        size={30}
      />
      <VStack spacing={1} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <UIText
          modifiers={[lineLimit(1), frame({ maxWidth: Infinity, alignment: 'leading' })]}>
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

  // Rows open the PROFILE, not the chat. That's the mockup's model — "a profile that's a
  // doorway" — and it also removes an ambiguity I'd built in by mistake: tapping the
  // monogram was supposed to open the profile while the rest of the row opened the chat,
  // but the row's own tap gesture swallowed the monogram's every time. Nested
  // onTapGesture doesn't reliably win in SwiftUI, and a hit target that small was
  // undiscoverable regardless. One destination per row; Message lives on the profile.
  const viewProfile = React.useCallback(
    (connection: ConnectionWithUser) => {
      if (connection.user?.handle) router.push(`/profile/${connection.user.handle}`);
    },
    [router],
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
                    onPress={() => viewProfile(c)}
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
                    onPress={() => viewProfile(c)}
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
                    onPress={() => viewProfile(c)}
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
