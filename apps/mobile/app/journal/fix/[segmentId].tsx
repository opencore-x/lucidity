import * as React from 'react';
import { KeyboardAvoidingView, Platform, TextInput, View, Text, Pressable } from 'react-native';
import { Stack, useLocalSearchParams, useRouter } from 'expo-router';
import { useJournalDay, useCorrectSegment } from '@/hooks/useJournal';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

const MUTED = '#8E8E93';

/**
 * Fixing what Whisper heard, on a screen rather than in an alert.
 *
 * This started as `Alert.prompt`, which looked right in code and fell over the moment it was
 * driven: an alert's text field is a SINGLE LINE, so a two-minute capture opens scrolled to
 * its own tail — "…A-A for Apple Q-U-A-R and so on." — with no way to see or navigate the
 * rest. Captures run to a couple of thousand characters by design; the control has to be a
 * real multi-line editor.
 *
 * Nested one level deeper than `journal/[date]` on purpose. A file at `journal/fix.tsx` would
 * be a static sibling of the dynamic `[date]` segment, and a static segment silently wins
 * forever — the same trap `HANDLE_RESERVED` exists for. `journal/fix/:segmentId` is three
 * segments and cannot collide with a two-segment date route.
 */
export default function FixWordsScreen() {
  const router = useRouter();
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const fg = COLORS[scheme].foreground;
  const bg = COLORS[scheme].background;

  const { segmentId, date } = useLocalSearchParams<{ segmentId: string; date: string }>();
  const localDate = typeof date === 'string' ? date : '';

  const day = useJournalDay(localDate || null);
  const correct = useCorrectSegment(localDate);

  const segment = day.data?.segments.find((s) => s.id === segmentId);

  const [text, setText] = React.useState<string | null>(null);
  // Seeded once the day has loaded, and only once — re-seeding on every render would throw
  // away what someone had typed the moment a background refetch landed.
  const value = text ?? segment?.correctedTranscript ?? segment?.transcript ?? '';

  const onSave = React.useCallback(() => {
    const trimmed = value.trim();
    // Emptying the field is "undo", not "store an empty correction" — the server reads null
    // as a return to the raw words.
    correct.mutate({ segmentId: String(segmentId), text: trimmed.length ? trimmed : null });
    router.back();
  }, [correct, segmentId, value, router]);

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Fix the words',
          headerRight: () => (
            <Pressable onPress={onSave} hitSlop={12}>
              <Text style={{ color: '#0A84FF', fontSize: 17, fontWeight: '600' }}>Save</Text>
            </Pressable>
          ),
        }}
      />
      <KeyboardAvoidingView
        style={{ flex: 1, backgroundColor: bg }}
        behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={{ flex: 1, padding: 16, gap: 12 }}>
          <Text style={{ color: MUTED, fontSize: 13 }}>
            The original stays recorded. This is what gets read back, and what the extractor
            reads — so a name fixed here is a name it can actually match.
          </Text>
          <TextInput
            value={value}
            onChangeText={setText}
            multiline
            autoFocus
            textAlignVertical="top"
            // Named on every branch. An undefined colour on RN Text/TextInput is flat black,
            // which is invisible on a near-black background and perfect in light mode — which
            // is exactly how that bug ships.
            style={{
              flex: 1,
              color: fg,
              fontSize: 16,
              lineHeight: 22,
              backgroundColor: scheme === 'dark' ? '#1C1C1E' : '#F2F2F7',
              borderRadius: 12,
              padding: 12,
            }}
          />
          {segment?.correctedTranscript ? (
            <Pressable
              onPress={() => setText(segment.transcript)}
              hitSlop={8}
              style={{ paddingVertical: 4 }}>
              <Text style={{ color: '#0A84FF', fontSize: 15 }}>Restore what was heard</Text>
            </Pressable>
          ) : null}
        </View>
      </KeyboardAvoidingView>
    </>
  );
}
