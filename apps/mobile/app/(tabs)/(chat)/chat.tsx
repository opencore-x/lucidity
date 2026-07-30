import * as React from 'react';
import { View } from 'react-native';
import { Stack, useRouter } from 'expo-router';
import {
  Host,
  List,
  Section,
  HStack,
  VStack,
  Image,
  Text as UIText,
} from '@expo/ui/swift-ui';
import { useCollapsingTitle, LargeTitleRow } from '@/lib/collapsingTitle';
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
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { UserMenu } from '@/components/user-menu';
import { ListBottomInset } from '@/components/native/ListBottomInset';
import { useConversations } from '@/hooks/useConversations';
import { usePendingRequests } from '@/hooks/useConnections';
import { useIsTyping } from '@/stores/chatTypingStore';
import { useNeedsHandle } from '@/hooks/useMe';
import { HandleGate } from '@/components/HandleGate';
import { formatRelativeTime } from '@/utils/helpers';
import type { ConversationSummary, ConnectionWithUser } from '@lucidity/shared';

const MUTED_GRAY = '#8E8E93';
const ICON_BLUE = '#0A84FF';

/**
 * Avatars are SF Symbol placeholders, not the user's real picture. @expo/ui's Image
 * only takes a local URI, so a remote `avatarUrl` cannot be rendered here — showing
 * initials or a fetched image needs either a plain RN Image outside the SwiftUI tree
 * or a local cache step. Deliberately left as a placeholder rather than half-done.
 */
function Avatar({ unread }: { unread: boolean }) {
  return (
    <Image
      systemName="person.crop.circle.fill"
      size={38}
      color={unread ? ICON_BLUE : MUTED_GRAY}
    />
  );
}

function ConversationRow({
  conversation,
  onPress,
}: {
  conversation: ConversationSummary;
  onPress: () => void;
}) {
  // Read per-row rather than passed down, so a ping in one thread re-renders only that
  // row instead of the whole list.
  const typing = useIsTyping(conversation.id);
  const unread = (conversation.unreadCount ?? 0) > 0;
  const other = conversation.otherUser;
  const title = other?.handle ? `@${other.handle}` : (other?.name ?? 'Unknown');

  // Typing outranks the stored preview: it's the more current fact about the thread,
  // and showing the last message while someone is mid-reply reads as stale.
  const preview = typing
    ? 'typing…'
    : (conversation.lastMessage?.content ?? 'No messages yet');

  return (
    <HStack
      spacing={12}
      modifiers={[contentShape(shapes.rectangle()), onTapGesture(onPress)]}>
      <Avatar unread={unread} />
      <VStack spacing={2} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <UIText
          modifiers={[
            font({ size: 16, weight: unread ? 'semibold' : 'regular' }),
            lineLimit(1),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
          ]}>
          {title}
        </UIText>
        <UIText
          modifiers={[
            font({ size: 14 }),
            foregroundStyle(typing ? ICON_BLUE : MUTED_GRAY),
            lineLimit(1),
            frame({ maxWidth: Infinity, alignment: 'leading' }),
          ]}>
          {preview}
        </UIText>
      </VStack>
      <VStack spacing={4}>
        {conversation.lastMessage?.createdAt ? (
          <UIText modifiers={[font({ size: 12 }), foregroundStyle(MUTED_GRAY)]}>
            {formatRelativeTime(new Date(conversation.lastMessage.createdAt))}
          </UIText>
        ) : null}
        {unread ? (
          <UIText
            modifiers={[
              font({ size: 12, weight: 'semibold' }),
              foregroundStyle(ICON_BLUE),
            ]}>
            {String(conversation.unreadCount)}
          </UIText>
        ) : null}
      </VStack>
    </HStack>
  );
}

function RequestRow({
  request,
  onPress,
}: {
  request: ConnectionWithUser;
  onPress: () => void;
}) {
  const handle = request.user?.handle ? `@${request.user.handle}` : 'Someone';
  return (
    <HStack
      spacing={12}
      modifiers={[contentShape(shapes.rectangle()), onTapGesture(onPress)]}>
      <Image systemName="person.crop.circle.badge.plus" size={28} color={ICON_BLUE} />
      <UIText modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        {`${handle} wants to connect`}
      </UIText>
      <Image systemName="chevron.right" size={12} color={MUTED_GRAY} />
    </HStack>
  );
}

export default function ChatScreen() {
  const { colorScheme: scheme } = useColorScheme();
  const router = useRouter();
  const { scrollModifier, headerTitle } = useCollapsingTitle('Chat');

  // null while unknown. Rendering the list during that gap would flash it before the
  // gate appeared, so this waits instead of guessing.
  const needsHandle = useNeedsHandle();

  const conversations = useConversations();
  const pending = usePendingRequests();

  const onRefresh = React.useCallback(async () => {
    await Promise.all([conversations.refetch(), pending.refetch()]);
  }, [conversations, pending]);

  const headerRight = React.useCallback(() => <UserMenu />, []);

  const rows = conversations.data ?? [];
  const requests = pending.data ?? [];

  // No handle means there is nothing coherent to show here — you can't be found and
  // can't address anyone — so the gate replaces the screen rather than sitting on top
  // of it as a dismissible prompt.
  if (needsHandle) {
    return (
      <>
        <Stack.Screen options={{ title: 'Chat', headerLargeTitle: false }} />
        <HandleGate />
      </>
    );
  }

  return (
    <>
      {/* headerLargeTitle:false is load-bearing — `LargeTitleRow` below draws the big
          title inside the list (so it scrolls with the content and collapses into the
          nav bar), and leaving the native large title on renders "Chat" twice. */}
      <Stack.Screen
        options={{ title: 'Chat', headerRight, headerLargeTitle: false, headerTitle }}
      />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List
            modifiers={[
              ...(scrollModifier ? [scrollModifier] : []),
              listStyle('insetGrouped'),
              refreshable(onRefresh),
            ]}>
            <LargeTitleRow title="Chat" />

            {requests.length > 0 ? (
              <Section title={`Requests (${requests.length})`}>
                {requests.map((r) => (
                  <RequestRow
                    key={r.id}
                    request={r}
                    onPress={() => router.push('/connections')}
                  />
                ))}
              </Section>
            ) : null}

            <Section title="Conversations">
              {/* A failed fetch must not read as "you have no conversations" — that sent
                  me hunting a phantom bug once already. Surface it instead. */}
              {conversations.isError ? (
                <VStack
                  spacing={6}
                  modifiers={[
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 32 }),
                  ]}>
                  <UIText modifiers={[foregroundStyle('#FF453A'), font({ size: 14 })]}>
                    {`Couldn’t load conversations`}
                  </UIText>
                  <UIText
                    modifiers={[
                      foregroundStyle(MUTED_GRAY),
                      font({ size: 12 }),
                      frame({ maxWidth: Infinity, alignment: 'center' }),
                    ]}>
                    {conversations.error instanceof Error
                      ? conversations.error.message
                      : 'Unknown error'}
                  </UIText>
                </VStack>
              ) : rows.length > 0 ? (
                rows.map((conversation) => (
                  <ConversationRow
                    key={conversation.id}
                    conversation={conversation}
                    onPress={() => router.push(`/chat/${conversation.id}`)}
                  />
                ))
              ) : (
                <UIText
                  modifiers={[
                    foregroundStyle(MUTED_GRAY),
                    frame({ maxWidth: Infinity, alignment: 'center' }),
                    padding({ vertical: 48 }),
                  ]}>
                  {requests.length > 0
                    ? 'Accept a request to start chatting'
                    : 'Connect with someone to start chatting'}
                </UIText>
              )}
            </Section>

            <ListBottomInset />
          </List>
        </Host>
      </View>
    </>
  );
}
