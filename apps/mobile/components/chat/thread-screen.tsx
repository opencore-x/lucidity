import * as React from 'react';
import {
  View,
  Text,
  FlatList,
  Keyboard,
  Platform,
  ActivityIndicator,
  AppState,
  type ViewToken,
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
import { Host, RNHostView, ZStack, VStack, Text as UIText } from '@expo/ui/swift-ui';
import { frame, padding, onGeometryChange, onTapGesture, foregroundStyle } from '@/lib/ui/modifiers';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useIsFocused, useHeaderHeight } from 'expo-router/react-navigation';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useDockedKeyboard } from '@/hooks/useDockedKeyboard';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { FONTS } from '@/lib/fonts';
import {
  useConversations,
  useMessages,
  useSendMessage,
  useMarkRead,
  useReceipts,
  useTypingPing,
  newMessageId,
} from '@/hooks/useConversations';
import { useMyUserId } from '@/hooks/useMe';
import { TaskComposer } from '@/components/native/TaskComposer';
import { TaskAssignmentNotice } from '@/components/chat/TaskAssignmentNotice';
import { GroupChatSheet } from '@/components/chat/group-chat-sheet';
import { ChatSettingsMenu } from '@/components/chat/ChatSettingsMenu';
import { chatReceiptLabel, VisibleReceiptTracker, type MessageWithAuthor } from '@lucidity/shared';

const BLUE = '#0A84FF';
const MUTED = '#8E8E93';

/** Native keyboard avoidance keeps the composer attached during interactive dismissal. */
function ThreadKeyboardSurface({ children, footer, scheme }: {
  children: React.ReactElement; footer: React.ReactElement; scheme: 'light' | 'dark';
}) {
  if (Platform.OS !== 'ios') return <View style={layout.flex1}>{children}{footer}</View>;
  return <Host style={layout.flex1} colorScheme={scheme} ignoreSafeArea="container">
    <ZStack alignment="bottom" modifiers={[frame({ maxWidth: Infinity, maxHeight: Infinity })]}>
      <RNHostView>{children}</RNHostView>
      {footer}
    </ZStack>
  </Host>;
}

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
  focused, receipt, group,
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
  receipt?: string;
  group?: boolean;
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
    {group && !mine && <Text style={{ marginHorizontal: 25, marginTop: 8, color: COLORS[scheme].mutedForeground, fontSize: 13, fontWeight: '600' }}>{message.authorName}</Text>}
    {messageContent}
    {receipt && <Text style={{ alignSelf: 'flex-end', marginHorizontal: 24, marginBottom: 3, color: COLORS[scheme].mutedForeground, fontSize: 12 }}>{receipt}</Text>}
    {message.lucidInvocation ? <View style={{ alignSelf: outgoing ? 'flex-end' : 'flex-start', width: '78%', marginHorizontal: 12, paddingHorizontal: 6, paddingTop: 2 }}>
      <LucidMessageStatus run={message.lucidInvocation} rowId={message.id} scheme={scheme} onOpen={onOpen} author={author} mine={mine} />
    </View> : null}
  </View>;
}

export default function ThreadScreen({ bottomInset }: { bottomInset?: number } = {}) {
  const { id, messageId } = useLocalSearchParams<{ id: string; messageId?: string }>();
  const [focusedId, setFocusedId] = React.useState(messageId);
  React.useEffect(() => setFocusedId(messageId), [id, messageId]);
  const { colorScheme: scheme } = useColorScheme();
  const insets = useSafeAreaInsets();
  const bottomClearance = bottomInset ?? insets.bottom;
  const [composerHeight, setComposerHeight] = React.useState(0);
  const floatingComposer = Platform.OS === 'ios';
  const router = useRouter();
  const screenFocused = useIsFocused();
  const headerHeight = useHeaderHeight();
  const [foreground, setForeground] = React.useState(AppState.currentState === 'active');
  React.useEffect(() => {
    const change = AppState.addEventListener('change', state => setForeground(state === 'active'));
    if (Platform.OS !== 'android') return () => change.remove();
    const blur = AppState.addEventListener('blur', () => setForeground(false));
    const focus = AppState.addEventListener('focus', () => setForeground(AppState.currentState === 'active'));
    return () => { change.remove(); blur.remove(); focus.remove(); };
  }, []);

  const myUserId = useMyUserId();
  // Title comes from the already-loaded conversation list rather than its own request —
  // you always arrive here from that list, so it's warm.
  const conversationsQuery = useConversations();
  const conversation = conversationsQuery.data?.find(row => row.id === id);
  const group = conversation?.kind === 'group' ? conversation : undefined;
  const other = conversation?.kind !== 'group' ? conversation?.otherUser : undefined;
  const [groupSheet, setGroupSheet] = React.useState(false);
  const [lastGroupId, setLastGroupId] = React.useState<string>();
  React.useEffect(() => { if (group) setLastGroupId(group.id); }, [group?.id]);
  const groupUnavailable = !!id && lastGroupId === id && !group;
  const joinedVersion = group?.joinedVersion;
  // Plain binding, not `other?.handle` read inside the callbacks below — the React
  // Compiler can't preserve memoization across an optional member expression that the
  // body then dereferences. Same trap as the profile screen.
  const otherHandle = other?.handle ?? null;
  const headerLabel = group?.title ?? (otherHandle ? `@${otherHandle}` : other?.name ?? 'Chat');
  const { data, isLoading, error: messagesError, refetch: refetchMessages } = useMessages(id, joinedVersion, !groupUnavailable);
  const safety = useMessagingSafety(other?.id);
  const send = useSendMessage(id ?? '', joinedVersion);
  const { mutateAsync: markRead } = useMarkRead(id ?? '');
  const { data: receipts } = useReceipts(id, screenFocused && foreground && !groupUnavailable);
  const receiptMap = React.useMemo(() => {
    const byMessage = new Map<string, NonNullable<typeof receipts>>();
    for (const receipt of receipts ?? []) {
      const rows = byMessage.get(receipt.messageId) ?? [];
      rows.push(receipt);
      byMessage.set(receipt.messageId, rows);
    }
    return byMessage;
  }, [receipts]);
  const pingTyping = useTypingPing(id);

  const otherId = other?.id;
  const canMessage = group?.canMessage ?? safety.data?.canMessage;
  const refreshAccess = () => group ? conversationsQuery.refetch() : safety.refetch();
  const headerRight = React.useCallback(() => group
    ? <Pressable accessibilityRole="button" onPress={() => setGroupSheet(true)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14 }}>
      <Text style={{ color: COLORS[scheme].foreground, fontWeight: '600' }}>Members</Text>
    </Pressable> : null, [group, scheme]);
  const headerTitle = React.useCallback(
    () => otherId ? (
      <ChatSettingsMenu label={headerLabel} scheme={scheme}
        onProfile={otherHandle ? () => router.push(`/profile/${otherHandle}`) : undefined}
        onPrivacy={() => router.push({ pathname: '/messaging-safety', params: { userId: otherId, handle: otherHandle ?? '' } })} />
    ) : <Text style={{ color: COLORS[scheme].foreground, fontSize: 17, fontWeight: '600' }}>{headerLabel}</Text>,
    [headerLabel, otherHandle, otherId, router, scheme],
  );

  const listRef = React.useRef<FlatList<ThreadMessage>>(null);
  const anchor = useQuery({ queryKey: ['conversations', id, 'message', focusedId, joinedVersion],
    queryFn: () => conversationsApi.message(id!, focusedId!), enabled: !!id && !!focusedId && !groupUnavailable, retry: false,
    refetchInterval: (query) => hasActiveLucid(query.state.data ? [query.state.data] : []) ? 3000 : false });
  const scope = `${id ?? ''}:${joinedVersion ?? 0}`;
  const currentScope = React.useRef(scope);
  currentScope.current = scope;
  const [older, setOlder] = React.useState<{ scope: string; rows: MessageWithAuthor[]; more: boolean }>();
  const [paging, setPaging] = React.useState<string>();
  const [pageError, setPageError] = React.useState<string>();
  const olderRows = older?.scope === scope ? older.rows : undefined;
  const more = older?.scope === scope ? older.more : (data?.length ?? 0) >= 50;
  async function loadEarlier() {
    const before = olderRows?.[0]?.id ?? data?.[0]?.id;
    if (!id || !before || paging === scope || !more) return;
    pinned.current = false;
    setPaging(scope);
    setPageError(undefined);
    try {
      const rows = await conversationsApi.messages(id, before);
      if (currentScope.current !== scope) return;
      setOlder({ scope, rows: [...rows, ...(olderRows ?? [])], more: rows.length >= 50 });
    } catch {
      if (currentScope.current === scope) setPageError(scope);
    } finally {
      setPaging(current => current === scope ? undefined : current);
    }
  }
  const messages = React.useMemo(() => {
    const rows = new Map([...(olderRows ?? []), ...(data ?? [])].map(item => [item.id, item]));
    if (anchor.data) rows.set(anchor.data.id, anchor.data);
    if (focusedId && (anchor.data === null || (anchor.error instanceof ApiError && [403, 404].includes(anchor.error.status)))) rows.delete(focusedId);
    return [...rows.values()].sort((a, b) => a.id.localeCompare(b.id)) as ThreadMessage[];
  }, [data, olderRows, anchor.data, anchor.error, focusedId]);
  const focusedIndex = messages.findIndex((message) => message.id === focusedId);
  const scrollAttempts = React.useRef(0);
  const touched = React.useRef(false);
  const pinned = React.useRef(true);
  const scrollTimer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => { scrollAttempts.current = 0; touched.current = false; }, [focusedId]);
  React.useEffect(() => {
    if (focusedIndex < 0) return;
    const frame = requestAnimationFrame(() => listRef.current?.scrollToIndex({ index: focusedIndex, viewPosition: 0.3, animated: false }));
    return () => cancelAnimationFrame(frame);
  }, [focusedIndex]);
  React.useEffect(() => () => clearTimeout(scrollTimer.current), []);

  const receiptTracker = React.useMemo(() => new VisibleReceiptTracker(), [id, myUserId, joinedVersion]);
  const viewport = React.useRef<View>(null);
  const rowViews = React.useRef(new Map<string, View>());
  const viewable = React.useRef<ThreadMessage[]>([]);
  const viewabilityConfig = React.useRef({ itemVisiblePercentThreshold: 1, minimumViewTime: 300 }).current;
  const onViewableItemsChanged = React.useCallback(({ viewableItems }: { viewableItems: ViewToken<ThreadMessage>[] }) => {
    viewable.current = viewableItems.map(token => token.item);
  }, []);
  React.useEffect(() => {
    if (!id || !myUserId || !screenFocused || !foreground || !canMessage || groupSheet || messagesError) return;
    let cancelled = false;
    const active = () => !cancelled && AppState.currentState === 'active';
    const inspect = () => {
      if (!active()) return;
      viewport.current?.measureInWindow((_x, y, width, height) => {
        const top = Math.max(y, headerHeight);
        const bottom = y + height - (floatingComposer ? composerHeight : 0);
        if (!active() || !width || bottom <= top || (floatingComposer && !composerHeight)) return;
        const candidates = viewable.current.filter(item => !item.pending && item.conversationId === id && !isMine(item, myUserId));
        const measurements = candidates.flatMap(item => {
          const view = rowViews.current.get(item.id);
          return view ? [new Promise<string | null>(resolve => {
            view.measureInWindow((_rx, rowTop, rowWidth, rowHeight) => {
              const visible = Math.min(rowTop + rowHeight, bottom) - Math.max(rowTop, top);
              resolve(rowWidth && rowHeight && visible >= Math.min(rowHeight, bottom - top) / 2 ? item.id : null);
            });
          })] : [];
        });
        void Promise.all(measurements).then(rows => {
          if (!active()) return;
          const current = new Set(viewable.current.map(item => item.id));
          void receiptTracker.report(rows.filter((row): row is string => !!row && current.has(row)), async ids => { await markRead(ids); });
        });
      });
    };
    const timer = setInterval(inspect, 800);
    return () => { cancelled = true; clearInterval(timer); };
  }, [id, myUserId, screenFocused, foreground, canMessage, groupSheet, messagesError, headerHeight, composerHeight, floatingComposer, markRead, receiptTracker]);

  // SwiftUI fields and route transitions can outlive a keyboard's will-event. Use the
  // same completed-frame tracking as Code before removing the iOS safe-area clearance.
  const iosKeyboardUp = useDockedKeyboard(Platform.OS === 'ios' ? bottomClearance : 0);
  const [androidKeyboardUp, setAndroidKeyboardUp] = React.useState(false);
  React.useEffect(() => {
    if (Platform.OS !== 'android') return;
    const show = Keyboard.addListener('keyboardDidShow', () => setAndroidKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardDidHide', () => setAndroidKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const keyboardUp = Platform.OS === 'ios' ? iosKeyboardUp : androidKeyboardUp;

  const [reply, setReply] = React.useState<{ scope: string; message: ThreadMessage }>();
  const replyTo = reply?.scope === scope ? reply.message : undefined;
  const replyToId = replyTo?.id;
  const pendingMessage = React.useRef<{ scope: string; id: string; content: string; replyToId?: string } | null>(null);
  const onSubmit = React.useCallback(
    async (content: string) => {
      if (!id) throw new Error('Conversation is unavailable.');
      const pending = pendingMessage.current;
      const attempt = pending?.scope === scope && pending.content === content && pending.replyToId === replyToId
        ? pending : { scope, content, replyToId, id: newMessageId() };
      pendingMessage.current = attempt;
      await send.mutateAsync(attempt);
      if (currentScope.current !== scope || pendingMessage.current !== attempt) return;
      pendingMessage.current = null;
      setReply(undefined);
      setFocusedId(undefined);
    },
    [id, send, replyToId, scope],
  );

  const onChangeText = React.useCallback(
    (text: string) => {
      if (!group && text.length > 0) pingTyping();
    },
    [pingTyping, group],
  );

  const renderItem = React.useCallback(
    ({ item }: { item: ThreadMessage }) => (
      <View collapsable={false} ref={node => {
        if (node) rowViews.current.set(item.id, node);
        else rowViews.current.delete(item.id);
      }}>
      <Bubble group={!!group} receipt={isMine(item, myUserId) && !item.pending && item.senderKind === 'human' ? chatReceiptLabel(receiptMap.get(item.id) ?? [], !!group) : undefined}
        message={item} mine={isMine(item, myUserId)} scheme={scheme} focused={item.id === focusedId} onOpen={setFocusedId} onReply={canMessage && !item.pending && !item.taskId ? () => setReply({ scope, message: item }) : undefined} onReport={!isMine(item, myUserId) && !item.pending ? () => router.push({ pathname: '/messaging-safety', params: { userId: group ? item.senderUserId : otherId ?? item.senderUserId, handle: group ? item.authorHandle ?? '' : otherHandle ?? '', messageId: item.id } }) : undefined} />
      </View>
    ),
    [myUserId, scheme, focusedId, otherId, otherHandle, router, canMessage, receiptMap, group, scope],
  );

  const composer = <TaskComposer persistent mentionLucid={!group} placeholder="Message"
    replyContext={replyTo ? { label: `Replying to ${replyTo.authorName}: ${replyTo.content}`, onCancel: () => setReply(undefined) } : undefined}
    onSubmit={onSubmit} onChangeText={onChangeText} />;
  const accessMessage = group ? 'Messaging is unavailable for this group.' : safety.error ? 'Could not check messaging access. Tap to retry.' : !safety.data ? 'Checking messaging access…' : safety.data.blockedByMe ? 'You blocked this person. Tap their name above, then Privacy settings to unblock.' : 'Messaging is unavailable. You may need to reconnect.';
  // Keep the composer in SwiftUI so interactive keyboard movement never waits for an RN layout.
  // Measure the full footer, including reply context, to reserve room in the transcript.
  const footer = Platform.OS === 'ios' ? (
    <VStack modifiers={[
      frame({ maxWidth: Infinity }),
      padding({ bottom: keyboardUp ? 0 : bottomClearance }),
      onGeometryChange(({ height }) => setComposerHeight(current => Math.abs(current - height) > 1 ? height : current)),
    ]}>
      {canMessage ? composer : <UIText modifiers={[
        foregroundStyle(MUTED), padding({ all: 16 }), onTapGesture(() => { void refreshAccess(); }),
      ]}>{accessMessage}</UIText>}
    </VStack>
  ) : (
    <View style={{ paddingBottom: keyboardUp ? 0 : bottomClearance }}>
      {canMessage ? <Host matchContents={{ vertical: true }} colorScheme={scheme}>{composer}</Host>
        : <Text style={{ color: MUTED, padding: 16 }} onPress={() => { void refreshAccess(); }}>{accessMessage}</Text>}
    </View>
  );

  return (
    <>
      <Stack.Screen
        options={{ title: headerLabel, headerLargeTitle: false, headerTitle, headerRight, headerTitleAlign: 'center' }}
      />
      {groupSheet && group && <GroupChatSheet group={group} onOpen={() => {}} onClose={() => setGroupSheet(false)} onLeave={() => {
        setGroupSheet(false);
        if (router.canGoBack()) router.back(); else router.replace('/(tabs)/(chat)/chat');
      }} />}
      {groupUnavailable ? <View style={{ padding: 20 }}><Text accessibilityRole="alert" style={{ color: COLORS[scheme].foreground }}>This group is no longer available.</Text></View>
        : <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <ThreadKeyboardSurface scheme={scheme} footer={footer}>
        <View style={layout.flex1}>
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
            <View ref={viewport} collapsable={false} style={layout.flex1}>
            <FlatList
              ref={listRef}
              data={messages}
              viewabilityConfig={viewabilityConfig}
              onViewableItemsChanged={onViewableItemsChanged}
              keyExtractor={(m) => m.id}
              // Native menu hosts lose their message view when Android clips a keyboard resize.
              removeClippedSubviews={false}
              renderItem={renderItem}
              style={{ flex: 1 }}
              keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
              scrollIndicatorInsets={{ bottom: floatingComposer ? composerHeight : 0 }}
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
                paddingTop: 12,
                paddingBottom: 12 + (floatingComposer ? composerHeight : 0),
              }}
              onContentSizeChange={() => {
                if (focusedIndex >= 0 && !touched.current) listRef.current?.scrollToIndex({ index: focusedIndex, viewPosition: 0.3, animated: false });
                else if (!focusedId && pinned.current) listRef.current?.scrollToEnd({ animated: false });
              }}
              maintainVisibleContentPosition={{ minIndexForVisible: 1 }}
              ListHeaderComponent={more ? <Pressable accessibilityRole="button" disabled={paging === scope}
                onPress={() => void loadEarlier()} style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
                <Text style={{ color: COLORS[scheme].mutedForeground }}>{paging === scope ? 'Loading earlier messages…' : pageError === scope ? 'Retry earlier messages' : 'Load earlier messages'}</Text>
              </Pressable> : null}
              scrollEventThrottle={32}
              onScroll={({ nativeEvent }) => {
                pinned.current = nativeEvent.contentSize.height - nativeEvent.contentOffset.y - nativeEvent.layoutMeasurement.height < 40;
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
            </View>
          )}
        </View>
      </ThreadKeyboardSurface>
      </View>}
    </>
  );
}
