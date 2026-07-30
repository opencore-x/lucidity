import * as React from 'react';
import {
  View,
  Text,
  TextInput,
  FlatList,
  Pressable,
  KeyboardAvoidingView,
  Platform,
  ActivityIndicator,
} from 'react-native';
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
import { HeaderGlassButton } from '@/components/native/HeaderGlassButton';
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
}: {
  message: ThreadMessage;
  mine: boolean;
  /** Needed explicitly: an incoming bubble's colours are BOTH theme-dependent, and the
   *  wrong default here is invisible in light mode. */
  scheme: 'light' | 'dark';
}) {
  const dark = scheme === 'dark';
  return (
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
  const { data, isLoading } = useMessages(id);
  const send = useSendMessage(id ?? '');
  const markRead = useMarkRead(id ?? '');
  const pingTyping = useTypingPing(id);

  // Opening the other person's profile from inside the thread, which is where iOS users
  // look for it (tap the name in Messages/WhatsApp). A header button rather than making
  // the title tappable: a nav-bar title isn't a reliable hit target here, and the glass
  // tray already exists for exactly this.
  const headerRight = React.useCallback(
    () =>
      otherHandle ? (
        <HeaderGlassButton
          systemImage="person.crop.circle"
          onPress={() => router.push(`/profile/${otherHandle}`)}
        />
      ) : null,
    [otherHandle, router],
  );

  const [draft, setDraft] = React.useState('');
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

  const onSubmit = React.useCallback(() => {
    const content = draft.trim();
    if (!content || !id) return;
    // Clear before awaiting so the field empties on tap rather than after the round
    // trip — the optimistic bubble is already carrying the text.
    setDraft('');
    send.mutate({ content, id: newMessageId() });
  }, [draft, id, send]);

  const onChangeDraft = React.useCallback(
    (text: string) => {
      setDraft(text);
      if (text.length > 0) pingTyping();
    },
    [pingTyping],
  );

  const renderItem = React.useCallback(
    ({ item }: { item: ThreadMessage }) => (
      <Bubble message={item} mine={isMine(item, myUserId)} scheme={scheme} />
    ),
    [myUserId, scheme],
  );

  return (
    <>
      <Stack.Screen
        options={{ title: headerLabel, headerLargeTitle: false, headerRight }}
      />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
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

        <View
          style={{
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 8,
            paddingHorizontal: 12,
            paddingTop: 8,
            paddingBottom: insets.bottom + 8,
            borderTopWidth: 0.5,
            borderTopColor: 'rgba(120,120,128,0.3)',
          }}>
          <TextInput
            value={draft}
            onChangeText={onChangeDraft}
            placeholder="Message"
            placeholderTextColor={MUTED}
            multiline
            style={{
              flex: 1,
              maxHeight: 120,
              minHeight: 38,
              paddingHorizontal: 14,
              paddingTop: 9,
              paddingBottom: 9,
              borderRadius: 19,
              backgroundColor: 'rgba(120,120,128,0.16)',
              color: COLORS[scheme].foreground,
              fontSize: 16,
            }}
            onSubmitEditing={onSubmit}
          />
          <Pressable
            onPress={onSubmit}
            disabled={draft.trim().length === 0}
            style={{
              width: 38,
              height: 38,
              borderRadius: 19,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: draft.trim().length > 0 ? BLUE : 'rgba(120,120,128,0.2)',
            }}>
            <Text style={{ color: '#fff', fontSize: 18, fontWeight: '600' }}>↑</Text>
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </>
  );
}
