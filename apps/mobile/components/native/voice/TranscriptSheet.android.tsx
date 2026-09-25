import * as React from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { SURFACES } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useLucid, type AskMessage } from '@/hooks/useLucidAsk';
import { useTranscriptSheetStore } from '@/stores/transcriptSheetStore';
import { MarkdownView } from '../MarkdownView';

const EMPTY_MESSAGES: never[] = [];

/**
 * The read-only transcript for the global voice overlay (#326) on Android.
 *
 * Voice is the input surface, so this exists purely to be read: no composer, no keyboard. Which
 * is what lets it be a sheet at all.
 *
 * iOS presents `ChatSurface` inside a SwiftUI `BottomSheet`. That is not reachable here: the
 * surface is `@expo/ui/swift-ui` and would come through the shim, and it carries a composer, a
 * long-press menu, tool rows, diff rows and a scroll-position binding that a read-only transcript
 * has no use for. So this is the bubbles and nothing else, in the Modal-plus-backdrop shape the
 * other Android sheets use (see `RoomDiagnostics.android.tsx`, which this matches on purpose).
 *
 * `MarkdownView` does the reply rendering, which is the part that would actually be missed: a
 * spoken answer arrives with lists and code in it, and a raw `Text` of the source is worse than
 * no transcript.
 */
function Bubble({ message, scheme }: { message: AskMessage; scheme: 'dark' | 'light' }) {
  const s = SURFACES[scheme];

  // A notice is a transcript marker rather than a turn: no request, nothing sent to the daemon.
  // It reads as a centred aside, never as something either side said.
  if (message.role === 'notice') {
    return <Text style={[styles.notice, { color: s.muted }]}>{message.text}</Text>;
  }

  const mine = message.role === 'user';
  return (
    <View
      style={[
        styles.bubble,
        mine
          ? { alignSelf: 'flex-end', backgroundColor: s.cardRaised }
          : { alignSelf: 'flex-start', backgroundColor: s.card },
      ]}>
      {mine ? (
        // Named on both branches, never left undefined: in React Native an undefined `color` on
        // Text is flat BLACK rather than the adaptive label colour, so a dark-scheme bubble would
        // come out unreadable while light mode looked perfect.
        <Text style={[styles.userText, { color: s.foreground }]}>{message.text}</Text>
      ) : (
        <MarkdownView content={message.text} dark={scheme === 'dark'} />
      )}
      {message.note ? <Text style={[styles.note, { color: s.muted }]}>{message.note}</Text> : null}
    </View>
  );
}

export function TranscriptSheet() {
  const isPresented = useTranscriptSheetStore((s) => s.open);
  const closeSheet = useTranscriptSheetStore((s) => s.close);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const s = SURFACES[scheme];

  const { sessions, setViewing } = useLucid();
  const messages = sessions[''] ?? EMPTY_MESSAGES;

  /**
   * The Ask screen used to do this from `useFocusEffect`, and it was the ONLY caller of
   * `setViewing('')`. Without it a finished turn stays in `needsAttention` forever and the tab bar
   * accessory never clears its green check.
   */
  React.useEffect(() => {
    if (!isPresented) return;
    setViewing('');
    return () => setViewing(null);
  }, [isPresented, setViewing]);

  const scrollRef = React.useRef<ScrollView>(null);

  return (
    <Modal
      transparent
      visible={isPresented}
      animationType="slide"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={closeSheet}>
      {/* Tap the dim area above the sheet to dismiss. The sheet is a plain View, NOT a Pressable:
          a Pressable wrapper claims the touch responder and swallows the inner ScrollView's pan.
          The backdrop is a separate sibling, so taps inside the sheet never reach it. */}
      <View style={styles.root}>
        <Pressable
          style={styles.backdrop}
          accessibilityRole="button"
          accessibilityLabel="Close the transcript"
          onPress={closeSheet}
        />
        <View style={[styles.sheet, { backgroundColor: s.background }]}>
          {/* Decoration: this is a Modal rather than a gesture-driven sheet. It is still the shape
              an Android reader expects at the top of one, and it says "this dismisses downward"
              better than a border does. */}
          <View style={[styles.handle, { backgroundColor: s.outline }]} />
          {messages.length === 0 ? (
            <Text style={[styles.empty, { color: s.muted }]}>
              Nothing yet. Tap the waveform and talk to Lucid.
            </Text>
          ) : (
            <ScrollView
              ref={scrollRef}
              contentContainerStyle={styles.list}
              onContentSizeChange={() => scrollRef.current?.scrollToEnd({ animated: false })}>
              {messages.map((m) => (
                <Bubble key={m.id} message={m} scheme={scheme} />
              ))}
            </ScrollView>
          )}
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.45)' },
  sheet: {
    height: '72%',
    borderTopLeftRadius: 28,
    borderTopRightRadius: 28,
    paddingTop: 8,
    elevation: 8,
  },
  handle: {
    width: 32,
    height: 4,
    borderRadius: 2,
    alignSelf: 'center',
    marginBottom: 8,
    opacity: 0.6,
  },
  list: { paddingHorizontal: 16, paddingBottom: 28, gap: 10 },
  bubble: { maxWidth: '86%', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 10 },
  userText: { fontSize: 15, lineHeight: 21 },
  note: { fontSize: 12, marginTop: 6 },
  notice: { fontSize: 12, textAlign: 'center', paddingVertical: 4 },
  empty: { fontSize: 14, textAlign: 'center', paddingTop: 40, paddingHorizontal: 32 },
});
