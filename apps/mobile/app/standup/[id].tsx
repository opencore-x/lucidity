import { openContentReport } from '@/lib/reportContent';
import * as React from 'react';
import {
  ActivityIndicator,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  Text,
  TextInput,
  View,
} from 'react-native';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Sparkles, ArrowUp } from 'lucide-react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { RNMonogram } from '@/components/native/RNMonogram';
import { useStandup, usePostStandup, draftToText } from '@/hooks/useStandup';
import { standupApi, type StandupMessage } from '@/api/standup';
import { useMe } from '@/hooks/useMe';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const today = new Date();
  const isToday = d.toDateString() === today.toDateString();
  if (isToday) return 'Today';
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
}

type Row =
  | { kind: 'separator'; id: string; label: string }
  | { kind: 'message'; id: string; message: StandupMessage };

/**
 * One continuous thread with date separators, rather than a thread per day.
 * Per-day means "what did we say on Tuesday" is a list of mostly-empty rooms.
 */
function toRows(messages: StandupMessage[]): Row[] {
  const rows: Row[] = [];
  let lastDay = '';
  for (const m of messages) {
    const day = new Date(m.createdAt).toDateString();
    if (day !== lastDay) {
      rows.push({ kind: 'separator', id: `sep-${day}`, label: dayLabel(m.createdAt) });
      lastDay = day;
    }
    rows.push({ kind: 'message', id: m.id, message: m });
  }
  return rows;
}

function Update({
  message,
  mine,
  scheme,
}: {
  message: StandupMessage;
  mine: boolean;
  scheme: 'light' | 'dark';
}) {
  return (
    <View style={{ flexDirection: 'row', gap: 10, paddingHorizontal: 16, paddingVertical: 8 }}>
      <RNMonogram
        name={message.authorName}
        handle={message.authorHandle}
        avatarUrl={message.authorAvatarUrl}
        size={30}
      />
      <View style={layout.flex1}>
        <Text style={{ color: MUTED, fontSize: 13, marginBottom: 2 }}>
          {mine ? 'You' : message.authorName}
        </Text>
        {/* An explicit colour on every branch. RN's default Text colour is flat
            black rather than the adaptive label, so an unset one is unreadable in
            dark mode and perfect in light — which is how that ships. */}
        <Text style={{ color: COLORS[scheme].foreground, fontSize: 16, lineHeight: 22 }}>
          {message.content}
        </Text>
        {!mine && <Pressable accessibilityRole="button" accessibilityLabel="Report message" style={{ minHeight: 44, justifyContent: 'center' }}
          onPress={() => router.push({ pathname: '/messaging-safety', params: { messageId: message.id, userId: message.senderUserId } })}>
          <Text style={{ color: COLORS[scheme].foreground }}>Report message</Text>
        </Pressable>}
      </View>
    </View>
  );
}

/**
 * A team's standup: a thread people post their update into, not a meeting.
 *
 * The Draft button is the reason this beats a WhatsApp group — nobody else can
 * pre-write your update, and Lucid can, from the tasks you actually closed. It
 * fills the composer and stops there. What gets posted is what you saw and sent.
 */
export default function StandupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();

  const { data: thread, isLoading, isError } = useStandup(id);
  const post = usePostStandup(id);
  const myUserId = useMe().data?.id ?? null;

  const [draft, setDraft] = React.useState('');
  const [drafting, setDrafting] = React.useState(false);
  const listRef = React.useRef<FlatList<Row>>(null);

  const rows = React.useMemo(() => toRows(thread?.messages ?? []), [thread?.messages]);

  const onSend = React.useCallback(() => {
    const content = draft.trim();
    if (!content) return;
    setDraft('');
    post.mutate(content);
  }, [draft, post]);

  const onDraft = React.useCallback(async () => {
    if (!id) return;
    setDrafting(true);
    try {
      const facts = await standupApi.draft(id);
      const text = draftToText(facts);
      // Nothing to say is worth saying plainly rather than filling the box with an
      // empty sentence someone then has to delete.
      setDraft(text || 'Nothing closed yesterday.');
    } finally {
      setDrafting(false);
    }
  }, [id]);

  const renderItem = React.useCallback(
    ({ item }: { item: Row }) =>
      item.kind === 'separator' ? (
        <Text
          style={{
            color: MUTED,
            fontSize: 13,
            textAlign: 'center',
            marginTop: 16,
            marginBottom: 4,
          }}>
          {item.label}
        </Text>
      ) : (
        <Update
          message={item.message}
          mine={item.message.senderUserId === myUserId}
          scheme={scheme}
        />
      ),
    [myUserId, scheme],
  );

  return (
    <>
      <Stack.Screen options={{ title: thread?.title ?? 'Standup', headerRight: () => thread ? (
        <Pressable accessibilityRole="button" accessibilityLabel="Report standup" onPress={() => openContentReport('standup', id)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 8 }}>
          <Text style={{ color: COLORS[scheme].foreground }}>Report</Text>
        </Pressable>
      ) : null }} />
      <KeyboardAvoidingView
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}
        style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        {isLoading ? (
          <View style={[layout.flex1, { justifyContent: 'center' }]}>
            <ActivityIndicator />
          </View>
        ) : isError ? (
          <View style={[layout.flex1, { justifyContent: 'center', paddingHorizontal: 32 }]}>
            <Text style={{ color: MUTED, textAlign: 'center' }}>
              Couldn&apos;t load this standup. Pull down to try again.
            </Text>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={rows}
            keyExtractor={(r) => r.id}
            renderItem={renderItem}
            style={layout.flex1}
            // Anchored to the bottom. Laid out from the top, the first row sits at
            // y=66 behind this stack's translucent header — drawing all along and
            // indistinguishable from an empty thread. Do NOT add
            // contentInsetAdjustmentBehavior alongside flexGrow.
            contentContainerStyle={{
              flexGrow: 1,
              justifyContent: 'flex-end',
              paddingVertical: 12,
            }}
            onContentSizeChange={() => listRef.current?.scrollToEnd({ animated: false })}
            ListEmptyComponent={
              <Text style={{ color: MUTED, textAlign: 'center', marginTop: 48 }}>
                Nobody has posted yet. Tap the sparkle for a first draft.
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
          <Pressable
            onPress={onDraft}
            disabled={drafting}
            accessibilityRole="button"
            accessibilityLabel="Draft my update"
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: 'rgba(120,120,128,0.24)',
              opacity: drafting ? 0.5 : 1,
            }}>
            {drafting ? <ActivityIndicator size="small" /> : <Sparkles size={18} color={BLUE} />}
          </Pressable>

          <TextInput
            value={draft}
            onChangeText={setDraft}
            placeholder="What did you do?"
            placeholderTextColor={MUTED}
            multiline
            style={{
              flex: 1,
              minHeight: 36,
              maxHeight: 140,
              paddingHorizontal: 14,
              paddingTop: 8,
              paddingBottom: 8,
              borderRadius: 18,
              backgroundColor: 'rgba(120,120,128,0.24)',
              color: COLORS[scheme].foreground,
              fontSize: 16,
            }}
          />

          <Pressable
            onPress={onSend}
            disabled={!draft.trim()}
            accessibilityRole="button"
            accessibilityLabel="Post update"
            style={{
              width: 36,
              height: 36,
              borderRadius: 18,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: draft.trim() ? BLUE : 'rgba(120,120,128,0.24)',
            }}>
            <ArrowUp size={18} color="#FFFFFF" />
          </Pressable>
        </View>
      </KeyboardAvoidingView>
    </>
  );
}
