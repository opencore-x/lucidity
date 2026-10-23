import * as React from 'react';
import {
  View,
  Text,
  FlatList,
  Keyboard,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
import { MenuView } from '@expo/ui/community/menu';
import { useMessagingSafety } from '@/hooks/useMessagingSafety';
import { Host } from '@expo/ui/swift-ui';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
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
}: {
  message: ThreadMessage;
  mine: boolean;
  /** Needed explicitly: an incoming bubble's colours are BOTH theme-dependent, and the
   *  wrong default here is invisible in light mode. */
  scheme: 'light' | 'dark';
  onReport?: () => void;
}) {
  const dark = scheme === 'dark';
  const bubble = (
    <View
      style={{
        alignSelf: mine ? 'flex-end' : 'flex-start',
        maxWidth: '78%',
        marginVertical: 3,
        marginHorizontal: 12,
        paddingHorizontal: 14,
        paddingVertical: 9,
        borderRadius: 18,
        // The incoming fill has to be lifted in dark mode. At 0.20 alpha over a near-black
        // background the bubble was so close to the page that it stopped reading as a
        // bubble at all; the sender's blue was doing all the work of distinguishing sides.
        backgroundColor: mine
          ? BLUE
          : dark
            ? 'rgba(120,120,128,0.36)'
            : 'rgba(120,120,128,0.20)',
        // A message still in flight is dimmed rather than badged — the whole bubble
        // reading as provisional is clearer than a small status glyph, and it needs no
        // extra layout that would shift when the ack arrives.
        opacity: message.pending ? 0.55 : 1,
      }}>
      {/* An explicit colour on BOTH branches. This used to be `mine ? '#fff' : undefined`,
          and RN's default Text colour is flat black rather than the adaptive label colour —
          so every incoming message rendered black on dark grey and was unreadable. It
          looked perfect in light mode, which is why it shipped. */}
      <Text
        style={{
          color: mine ? '#FFFFFF' : COLORS[scheme].foreground,
          fontSize: 16,
        }}>
        {message.content}
      </Text>
    </View>
  );
  return onReport ? (
    <MenuView shouldOpenOnLongPress actions={[{ id: 'report', title: 'Report message' }]}
      onPressAction={() => onReport()}>{bubble}</MenuView>
  ) : bubble;
}

export default function ThreadScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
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
      <MenuView
        title="Chat settings"
        actions={[
          ...(otherHandle ? [{ id: 'profile', title: 'View profile' }] : []),
          { id: 'privacy', title: 'Privacy settings' },
        ]}
        onPressAction={({ nativeEvent }) => {
          if (nativeEvent.event === 'profile' && otherHandle) {
            router.push(`/profile/${otherHandle}`);
          } else if (nativeEvent.event === 'privacy') {
            router.push({ pathname: '/messaging-safety', params: { userId: otherId, handle: otherHandle ?? '' } });
          }
        }}>
        <View
          accessible
          accessibilityRole="button"
          accessibilityLabel={`${headerLabel}, chat settings`}
          accessibilityHint="Opens profile and privacy settings"
          style={{ minHeight: 44, paddingHorizontal: 12, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
          <Text numberOfLines={1} style={{ color: COLORS[scheme].foreground, fontSize: 17, fontWeight: '600', flexShrink: 1 }}>
            {headerLabel}
          </Text>
          <Text accessible={false} style={{ color: MUTED, fontSize: 14 }}>⌄</Text>
        </View>
      </MenuView>
    ) : <Text style={{ color: COLORS[scheme].foreground, fontSize: 17, fontWeight: '600' }}>{headerLabel}</Text>,
    [headerLabel, otherHandle, otherId, router, scheme],
  );

  const listRef = React.useRef<FlatList<ThreadMessage>>(null);

  const messages = (data ?? []) as ThreadMessage[];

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

  const pendingMessage = React.useRef<{ id: string; content: string } | null>(null);
  const onSubmit = React.useCallback(
    async (content: string) => {
      if (!id) throw new Error('Conversation is unavailable.');
      if (!pendingMessage.current || pendingMessage.current.content !== content)
        pendingMessage.current = { content, id: newMessageId() };
      await send.mutateAsync(pendingMessage.current);
      pendingMessage.current = null;
    },
    [id, send],
  );

  const onChangeText = React.useCallback(
    (text: string) => {
      if (text.length > 0) pingTyping();
    },
    [pingTyping],
  );

  const renderItem = React.useCallback(
    ({ item }: { item: ThreadMessage }) => (
      <Bubble message={item} mine={isMine(item, myUserId)} scheme={scheme} onReport={!isMine(item, myUserId) && !item.pending && otherId ? () => router.push({ pathname: '/messaging-safety', params: { userId: otherId, handle: otherHandle ?? '', messageId: item.id } }) : undefined} />
    ),
    [myUserId, scheme, otherId, otherHandle, router],
  );

  return (
    <>
      <Stack.Screen
        options={{ title: headerLabel, headerLargeTitle: false, headerTitle, headerTitleAlign: 'center' }}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        {messagesError && <Text accessibilityRole="alert" style={{ color: COLORS[scheme].foreground, padding: 16 }} onPress={() => { void refetchMessages(); }}>
          Could not load messages. Tap to retry.
        </Text>}
        {isLoading ? (
          <View style={[layout.flex1, { justifyContent: 'center' }]}>
            <ActivityIndicator />
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={messages}
            keyExtractor={(m) => m.id}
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
            onContentSizeChange={() =>
              listRef.current?.scrollToEnd({ animated: false })
            }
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
          {safety.data?.canMessage ? <Host
            matchContents={{ vertical: true }}
            ignoreSafeArea="keyboard"
            colorScheme={scheme}>
            <TaskComposer
              persistent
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
