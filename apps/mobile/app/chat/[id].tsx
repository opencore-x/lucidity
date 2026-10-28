import * as React from 'react';
import {
  View,
  Text,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
  Pressable,
  useWindowDimensions,
} from 'react-native';
import { MenuView } from '@expo/ui/community/menu';
import { useQuery } from '@tanstack/react-query';
import { conversationsApi } from '@/api/social';
import { ApiError } from '@/api/client';
import { LucidMessageStatus } from '@/components/chat/LucidMessageStatus';
import { hasActiveLucid } from '@/lib/lucidInvocationView';
import { useMessagingSafety } from '@/hooks/useMessagingSafety';
import { Host } from '@expo/ui/swift-ui';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { FONTS } from '@/lib/fonts';
import {
  useConversations,
  useMessages,
  useSendMessage,
  useMarkRead,
  useTypingPing,
  newMessageId,
} from '@/hooks/useConversations';
import { useMyUserId } from '@/hooks/useMe';
import { TaskComposer } from '@/components/native/TaskComposer';
import { TaskAssignmentNotice } from '@/components/chat/TaskAssignmentNotice';
import { ChatSettingsMenu } from '@/components/chat/ChatSettingsMenu';
import type { MessageWithAuthor } from '@lucidity/shared';

const BLUE = '#0A84FF';
const MUTED = '#8E8E93';

/**
 * A message with the client-only `pending` flag the optimistic path adds. Not part of
 * the server shape, which is why it's a local intersection rather than a schema field.
 */
type ThreadMessage = MessageWithAuthor & { pending?: boolean };

/**
 * Whether this bubble is mine.
 *
 * The optimistic row is written with senderUserId 'me' because the composer doesn't
 * know the real user id, and the server's copy that replaces it carries the true id.
 * So "mine" has to accept both — checking only the real id would make an in-flight
 * bubble jump sides for the instant before the ack lands.
 */
function isMine(m: ThreadMessage, myUserId: string | null): boolean {
  return m.senderUserId === 'me' || (myUserId !== null && m.senderUserId === myUserId);
}

function Bubble({
  message,
  mine,
  scheme,
  onReport,
  onReply,
  onOpen,
  focused,
}: {
  message: ThreadMessage;
  mine: boolean;
  /** Needed explicitly: an incoming bubble's colours are BOTH theme-dependent, and the
   *  wrong default here is invisible in light mode. */
  scheme: 'light' | 'dark';
  onReport?: () => void;
  onReply?: () => void;
  onOpen: (id: string) => void;
  focused: boolean;
}) {
  const { width, fontScale } = useWindowDimensions();
  const dark = scheme === 'dark';
  const lucidReply = message.senderKind === 'agent' && !!message.lucidInvocation;
  const outgoing = mine && !lucidReply;
  const author = message.authorHandle ? `@${message.authorHandle}` : message.authorName || (mine ? 'you' : 'the author');
  // Android native menus intercept descendant presses, including task and reply links.
  const inlineActions = Platform.OS === 'android' && !!(message.replyToId || message.taskId);
  const bubble = message.taskId ? <TaskAssignmentNotice message={message} scheme={scheme} /> : (
    <View
      testID={`message-content-${message.id}`}
      style={{
        alignSelf: outgoing ? 'flex-end' : 'flex-start',
        maxWidth: '78%',
        marginVertical: 3,
        marginHorizontal: 12,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: 18,
        // The incoming fill has to be lifted in dark mode. At 0.20 alpha over a near-black
        // background the bubble was so close to the page that it stopped reading as a
        // bubble at all; the sender's blue was doing all the work of distinguishing sides.
        borderWidth: focused ? 2 : 0,
        borderColor: dark ? '#80BFFF' : '#003D80',
        backgroundColor: outgoing
          ? BLUE
          : dark
            ? 'rgba(120,120,128,0.36)'
            : 'rgba(120,120,128,0.20)',
        // A message still in flight is dimmed rather than badged — the whole bubble
        // reading as provisional is clearer than a small status glyph, and it needs no
        // extra layout that would shift when the ack arrives.
        opacity: message.pending ? 0.55 : 1,
      }}>
      {message.replyToId ? <Pressable accessibilityRole="button" accessibilityLabel="View replied message"
        onPress={() => onOpen(message.replyToId!)} style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: outgoing ? '#fff' : COLORS[scheme].foreground, fontWeight: '600' }}>Reply to a message</Text>
      </Pressable> : null}
      {/* An explicit colour on BOTH branches. This used to be `mine ? '#fff' : undefined`,
          and RN's default Text colour is flat black rather than the adaptive label colour —
          so every incoming message rendered black on dark grey and was unreadable. It
          looked perfect in light mode, which is why it shipped. */}
      <Text
        style={{
          color: outgoing ? '#FFFFFF' : COLORS[scheme].foreground,
          fontFamily: FONTS.regular,
          fontSize: 17,
        }}>
        {message.senderKind === 'agent' && !lucidReply ? `${author} · via AI\n` : ''}{message.content}
      </Text>
      {inlineActions ? [{ label: 'Reply', action: onReply }, { label: 'Report message', action: onReport }].filter(item => item.action).map(item => (
        <Pressable key={item.label} accessibilityRole="button" onPress={item.action} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: outgoing ? '#fff' : COLORS[scheme].foreground }}>{item.label}</Text>
        </Pressable>
      )) : null}
    </View>
  );
  const messageContent = !inlineActions && (onReport || onReply) ? (
    <MenuView shouldOpenOnLongPress actions={[...(onReply ? [{ id: 'reply', title: 'Reply' }] : []), ...(onReport ? [{ id: 'report', title: 'Report message' }] : [])]}
      onPressAction={({ nativeEvent }) => nativeEvent.event === 'reply' ? onReply?.() : onReport?.()}><View style={{ width }}>{bubble}</View></MenuView>
  ) : message.taskId && inlineActions ? <View>
    {bubble}
    {onReport ? <Pressable accessibilityRole="button" onPress={onReport}
      style={{ minHeight: 48, justifyContent: 'center', marginHorizontal: 26 }}>
      <Text style={{ color: COLORS[scheme].foreground }}>Report message</Text>
    </Pressable> : null}
  </View> : bubble;
  // Recreate native text measurement when Dynamic Type changes while the thread is open.
  return <View key={fontScale} style={{ marginVertical: message.lucidInvocation ? 8 : 0 }}>
    {lucidReply ? <View style={{ marginHorizontal: 26, marginBottom: 5, maxWidth: '78%', flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: 8 }}>
      <Text style={{ color: COLORS[scheme].foreground, fontFamily: FONTS.semibold, fontSize: 14 }}>Lucid</Text>
      <Text style={{ color: COLORS[scheme].mutedForeground, fontFamily: FONTS.regular, fontSize: 12 }}>
        Requested by {mine ? 'you' : author}
      </Text>
    </View> : null}
    {messageContent}
    {message.lucidInvocation ? <View style={{ alignSelf: outgoing ? 'flex-end' : 'flex-start', width: '78%', marginHorizontal: 12, paddingHorizontal: 6, paddingTop: 2 }}>
      <LucidMessageStatus run={message.lucidInvocation} rowId={message.id} scheme={scheme} onOpen={onOpen} author={author} mine={mine} />
    </View> : null}
  </View>;
}

export default function ThreadScreen() {
  const { id, messageId } = useLocalSearchParams<{ id: string; messageId?: string }>();
  const [focusedId, setFocusedId] = React.useState(messageId);
  React.useEffect(() => setFocusedId(messageId), [id, messageId]);
  const { colorScheme: scheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();

  const myUserId = useMyUserId();
  // Title comes from the already-loaded conversation list rather than its own request —
  // you always arrive here from that list, so it's warm.
  const { data: conversations } = useConversations();
  const other = conversations?.find((c) => c.id === id)?.otherUser;
  // Plain binding, not `other?.handle` read inside the callbacks below — the React
  // Compiler can't preserve memoization across an optional member expression that the
  // body then dereferences. Same trap as the profile screen.
  const otherHandle = other?.handle ?? null;
  const headerLabel = otherHandle ? `@${otherHandle}` : (other?.name ?? 'Chat');
  const { data, isLoading, error: messagesError, refetch: refetchMessages } = useMessages(id);
  const safety = useMessagingSafety(other?.id);
  const send = useSendMessage(id ?? '');
  const markRead = useMarkRead(id ?? '');
  const pingTyping = useTypingPing(id);

  const otherId = other?.id;
  const headerTitle = React.useCallback(
    () => otherId ? (
      <ChatSettingsMenu label={headerLabel} scheme={scheme}
        onProfile={otherHandle ? () => router.push(`/profile/${otherHandle}`) : undefined}
        onPrivacy={() => router.push({ pathname: '/messaging-safety', params: { userId: otherId, handle: otherHandle ?? '' } })} />
    ) : <Text style={{ color: COLORS[scheme].foreground, fontSize: 17, fontWeight: '600' }}>{headerLabel}</Text>,
    [headerLabel, otherHandle, otherId, router, scheme],
  );

  const listRef = React.useRef<FlatList<ThreadMessage>>(null);
  const anchor = useQuery({ queryKey: ['conversations', id, 'message', focusedId],
    queryFn: () => conversationsApi.message(id!, focusedId!), enabled: !!id && !!focusedId, retry: false,
    refetchInterval: (query) => hasActiveLucid(query.state.data ? [query.state.data] : []) ? 3000 : false });
  const messages = React.useMemo(() => {
    const rows = new Map((data ?? []).map((item) => [item.id, item]));
    if (anchor.data) rows.set(anchor.data.id, anchor.data);
    if (focusedId && (anchor.data === null || (anchor.error instanceof ApiError && [403, 404].includes(anchor.error.status)))) rows.delete(focusedId);
    return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id)) as ThreadMessage[];
  }, [data, anchor.data, anchor.error, focusedId]);
  const focusedIndex = messages.findIndex((message) => message.id === focusedId);
  const scrollAttempts = React.useRef(0);
  const touched = React.useRef(false);
  const scrollTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => { scrollAttempts.current = 0; touched.current = false; }, [focusedId]);
  React.useEffect(() => {
    if (focusedIndex < 0) return;
    const frame = requestAnimationFrame(() => listRef.current?.scrollToIndex({ index: focusedIndex, viewPosition: 0.3, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [focusedIndex]);
  React.useEffect(() => () => clearTimeout(scrollTimer.current), []);

  // The thread is open, so anything in it has been seen. Keyed on the newest message
  // id rather than length so a replaced optimistic row doesn't re-trigger it.
  const newestId = messages.length > 0 ? messages[messages.length - 1]!.id : null;
  React.useEffect(() => {
    if (!id || !newestId) return;
    markRead.mutate(newestId);
    // markRead is a stable mutation object per render of this hook; including it would
    // re-run this on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, newestId]);

  // The composer floats a home-indicator's height above the bottom while the keyboard is
  // down, and sits flush on the keys while it's up — the keyboard already covers that
  // space, so keeping the inset there would leave a dead band under the glass.
  //
  // iOS gets the `will` events, which lead the animation so the inset eases out in step with
  // the keys. Android never fires them at all: it only has `did`, so subscribing to `will`
  // there left `keyboardUp` stuck false for the life of the screen and the inset was never
  // dropped. Nothing visibly broke, because `TaskComposer.android` measures its own overlap
  // and lifted the bar correctly regardless — the inset just stayed as dead space behind the
  // keys. This is a ROUTE, so it can't have a `.android.tsx` twin (`require.context` has no
  // platform filter and the twin would ship in the iOS bundle); the branch lives here instead.
  const [keyboardUp, setKeyboardUp] = React.useState(false);
  React.useEffect(() => {
    const ios = Platform.OS === 'ios';
    const show = Keyboard.addListener(ios ? 'keyboardWillShow' : 'keyboardDidShow', () =>
      setKeyboardUp(true),
    );
    const hide = Keyboard.addListener(ios ? 'keyboardWillHide' : 'keyboardDidHide', () =>
      setKeyboardUp(false),
    );
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);

  const [replyTo, setReplyTo] = React.useState<ThreadMessage | null>(null);
  const replyToId = replyTo?.id;
  const pendingMessage = React.useRef<{ id: string; content: string; replyToId?: string } | null>(null);
  const onSubmit = React.useCallback(
    async (content: string) => {
      if (!id) throw new Error('Conversation is unavailable.');
      if (!pendingMessage.current || pendingMessage.current.content !== content || pendingMessage.current.replyToId !== replyToId)
        pendingMessage.current = { content, replyToId, id: newMessageId() };
      await send.mutateAsync(pendingMessage.current);
      pendingMessage.current = null;
      setReplyTo(null);
      setFocusedId(undefined);
    },
    [id, send, replyToId],
  );

  const onChangeText = React.useCallback(
    (text: string) => {
      if (text.length > 0) pingTyping();
    },
    [pingTyping],
  );

  const renderItem = React.useCallback(
    ({ item }: { item: ThreadMessage }) => (
      <Bubble message={item} mine={isMine(item, myUserId)} scheme={scheme} focused={item.id === focusedId} onOpen={setFocusedId} onReply={safety.data?.canMessage && !item.pending && !item.taskId ? () => setReplyTo(item) : undefined} onReport={!isMine(item, myUserId) && !item.pending && otherId ? () => router.push({ pathname: '/messaging-safety', params: { userId: otherId, handle: otherHandle ?? '', messageId: item.id } }) : undefined} />
    ),
    [myUserId, scheme, focusedId, otherId, otherHandle, router, safety.data?.canMessage],
  );

  return (
    <>
      <Stack.Screen
        options={{ title: headerLabel, headerLargeTitle: false, headerTitle, headerTitleAlign: 'center' }}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        // The transparent header overlays this full-window screen, so its origin
        // already matches keyboard coordinates. A header offset adds a blank gap.
        style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        {messagesError && <Text accessibilityRole="alert" style={{ color: COLORS[scheme].foreground, padding: 16 }} onPress={() => { void refetchMessages(); }}>
          Could not load messages. Tap to retry.
        </Text>}
        {focusedId && (anchor.isError || anchor.data === null) ? <Text accessibilityRole="alert"
          style={{ color: COLORS[scheme].foreground, padding: 16 }} onPress={() => { void anchor.refetch(); }}>
          {anchor.isError ? 'Could not load the linked message. Tap to retry.' : 'This message was deleted or is no longer available.'}
        </Text> : null}
        {focusedId ? <Pressable accessibilityRole="button" onPress={() => { setFocusedId(undefined); listRef.current?.scrollToEnd({ animated: false }); }}
          style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 16 }}>
          <Text style={{ color: COLORS[scheme].foreground, fontSize: 15 }}>Latest messages</Text>
        </Pressable> : null}
        {isLoading ? (
          <View style={[layout.flex1, { justifyContent: 'center' }]}>
            <ActivityIndicator />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m.id}
            // Native menu hosts lose their message view when Android clips a keyboard resize.
            removeClippedSubviews={false}
            renderItem={renderItem}
            style={{ flex: 1 }}
            // Anchor to the BOTTOM. `flexGrow: 1` + `justifyContent: 'flex-end'` makes a
            // short thread sit above the composer the way every chat app does, instead of
            // starting at the top — where, with this stack's translucent header, the first
            // message rendered at y=66 and was completely hidden behind the nav bar. It
            // was drawing all along; it just wasn't visible.
            //
            // Do NOT add `contentInsetAdjustmentBehavior="automatic"` here. It adds a
            // header-sized top inset that fights `flexGrow: 1` — content ends up taller
            // than the viewport while the offset stays at the top, so with more than one
            // message everything but the first drops below the fold. Older messages
            // scrolling under the translucent header is the normal iOS look anyway.
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'flex-end',
              paddingVertical: 12,
            }}
            onContentSizeChange={() => {
              if (focusedIndex >= 0 && !touched.current) listRef.current?.scrollToIndex({ index: focusedIndex, viewPosition: 0.3, animated: false });
              else if (!focusedId) listRef.current?.scrollToEnd({ animated: false });
            }}
            onScrollBeginDrag={() => { touched.current = true; }}
            onScrollToIndexFailed={({ index, averageItemLength }) => {
              if (scrollAttempts.current++ >= 3) return;
              listRef.current?.scrollToOffset({ offset: index * averageItemLength, animated: false });
              clearTimeout(scrollTimer.current);
              scrollTimer.current = setTimeout(() => listRef.current?.scrollToIndex({ index, viewPosition: 0.3, animated: false }), 100);
            }}
            ListEmptyComponent={
              <Text
                style={{
                  color: MUTED,
                  textAlign: 'center',
                  marginTop: 48,
                }}>
                Say something
              </Text>
            }
          />
        )}

        {/* The same glass composer the task lists and the task sheet use, in its chat mode:
            no ✕, no autofocus, clears itself on send. Docked rather than floated over the
            transcript, so the last bubble is never behind it.

            `matchContents` is VERTICAL ONLY. A plain `matchContents` sizes both axes from the
            SwiftUI content, and the composer's `frame({ maxWidth: Infinity })` has nothing to
            fill in that case — it collapses to the width of the placeholder. Height from the
            content, width from RN's flex, which is the full screen.

            `ignoreSafeArea="keyboard"`: the KeyboardAvoidingView above already lifts this
            above the keys. Left to itself SwiftUI would apply its OWN keyboard avoidance on
            top of that and the composer would ride a whole keyboard too high. */}
        <View style={{ paddingBottom: keyboardUp ? 0 : insets.bottom }}>
          {replyTo ? <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
            <Text style={{ color: COLORS[scheme].foreground, fontSize: 15 }} numberOfLines={2}>Replying to {replyTo.authorName}: {replyTo.content}</Text>
            <Pressable accessibilityRole="button" onPress={() => setReplyTo(null)} style={{ minHeight: 44, justifyContent: 'center' }}>
              <Text style={{ color: COLORS[scheme].foreground }}>Cancel reply</Text>
            </Pressable>
          </View> : null}
          {safety.data?.canMessage ? <Host
            matchContents={{ vertical: true }}
            ignoreSafeArea="keyboard"
            colorScheme={scheme}>
            <TaskComposer
              persistent
              mentionLucid
              placeholder="Message"
              onSubmit={onSubmit}
              onChangeText={onChangeText}
            />
          </Host> : <Text style={{ color: MUTED, padding: 16 }} onPress={() => { void safety.refetch(); }}>
            {safety.error ? 'Could not check messaging access. Tap to retry.' : !safety.data ? 'Checking messaging access…' : safety.data.blockedByMe ? 'You blocked this person. Tap their name above, then Privacy settings to unblock.' : 'Messaging is unavailable. You may need to reconnect.'}
          </Text>}
        </View>
      </KeyboardAvoidingView>
    </>
  );
}
