import * as React from 'react';
import { View, ActivityIndicator, Alert, StyleSheet } from 'react-native';
import { Stack } from 'expo-router';
import {
  Host,
  List,
  Section,
  VStack,
  HStack,
  Spacer,
  Image,
  Button,
  Text as UIText,
} from '@expo/ui/swift-ui';
import {
  listStyle,
  foregroundStyle,
  font,
  padding,
  buttonStyle,
  lineLimit,
  contentShape,
  shapes,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { layout } from '@/lib/layout';
import { COLORS } from '@/lib/theme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useEnvStore } from '@/stores/envStore';
import { useJournalCapture, useJournalDay, useDeleteSegment } from '@/hooks/useJournal';
import { localDateOf } from '@/lib/localDate';
import type { JournalSegment } from '@lucidity/shared';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';
const RED = '#FF453A';

/** Module scope on purpose: a clock read inside the component reads as impure to the
 *  React Compiler, and this only ever runs from a capture callback. */
function msSince(start: Date): number {
  return Math.max(0, new Date().getTime() - start.getTime());
}

function timeOf(iso: string | Date): string {
  const d = typeof iso === 'string' ? new Date(iso) : iso;
  return d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/**
 * Voice journal (#368).
 *
 * Lives at the root of the stack rather than inside a tab group, for the reason
 * `app/chat/[id].tsx` gives: a screen whose whole job is a capture control shouldn't be
 * arguing with the tab bar over the bottom of the screen.
 *
 * The design constraint is the car. Nothing here should need reading — one target, one
 * tap to start, one tap to stop, and the words are safe the moment they're transcribed
 * whether or not there's any signal.
 */
export default function JournalScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const fg = COLORS[scheme].foreground;

  const today = React.useMemo(() => localDateOf(new Date()), []);
  const { capture, pending } = useJournalCapture();
  const day = useJournalDay(today);
  const remove = useDeleteSegment(today);

  // Names the actual engine on the capture ('whisper-small', 'apple'), which is the first
  // thing worth knowing when re-reading a garbled day.
  const sttModelId = useEnvStore((st) => st.sttModelId);

  const segmentStartRef = React.useRef<Date>(new Date());

  const voice = useVoiceInput({
    enabled: true,
    // Each committed transcript is exactly one segment — including the ones the cap
    // produced mid-flow, which is what makes a long drive land as a readable sequence
    // rather than one wall of text.
    onFinal: (text) => {
      const startedAt = segmentStartRef.current;
      segmentStartRef.current = new Date();
      void capture({
        transcript: text,
        capturedAt: startedAt,
        durationMs: msSince(startedAt),
        source: 'voice',
        engine: sttModelId ?? 'apple',
      });
    },
    onRecordingStart: () => {
      segmentStartRef.current = new Date();
    },
    rollOverAtCap: true,
  });

  const listening = voice.recording;
  const segments = day.data?.segments ?? [];

  const onToggle = React.useCallback(() => {
    if (voice.supported === false) {
      Alert.alert('Voice unavailable', 'Speech recognition is not available on this device.');
      return;
    }
    if (voice.open) voice.toggle();
    else voice.openSession();
  }, [voice]);

  const onDelete = React.useCallback(
    (segment: JournalSegment) => {
      Alert.alert('Delete this capture?', segment.transcript.slice(0, 100), [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Delete', style: 'destructive', onPress: () => remove.mutate(segment.id) },
      ]);
    },
    [remove],
  );

  return (
    <>
      <Stack.Screen options={{ title: 'Journal' }} />
      <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
        <Host style={{ flex: 1 }} colorScheme={scheme}>
          <List modifiers={[listStyle('insetGrouped')]}>
            <Section
              footer={
                <UIText>
                  {pending > 0
                    ? `${pending} capture${pending === 1 ? '' : 's'} waiting for a connection. They're saved on this phone.`
                    : 'Tap, talk, tap again. Long thoughts split themselves as you go.'}
                </UIText>
              }>
              <Button onPress={onToggle} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <Image
                    systemName={listening ? 'stop.circle.fill' : 'mic.circle.fill'}
                    size={30}
                    color={listening ? RED : BLUE}
                  />
                  <VStack alignment="leading" spacing={2}>
                    <UIText
                      modifiers={[
                        foregroundStyle(listening ? RED : BLUE),
                        font({ size: 17, weight: 'semibold' }),
                      ]}>
                      {voice.stopping ? 'Transcribing…' : listening ? 'Stop' : 'Start talking'}
                    </UIText>
                    <UIText modifiers={[foregroundStyle(MUTED), font({ size: 13 })]}>
                      {listening ? 'Listening' : `${voice.tier} recognition`}
                    </UIText>
                  </VStack>
                  <Spacer />
                </HStack>
              </Button>
            </Section>

            {voice.partial ? (
              <Section title="Saying">
                <UIText modifiers={[foregroundStyle(fg), font({ size: 16 })]}>
                  {voice.partial}
                </UIText>
              </Section>
            ) : null}

            <Section
              title="Today"
              footer={
                segments.length === 0 && !day.isLoading ? (
                  <UIText>{'Nothing yet today.'}</UIText>
                ) : undefined
              }>
              {segments.map((segment) => (
                <Button
                  key={segment.id}
                  onPress={() => onDelete(segment)}
                  modifiers={[buttonStyle('plain')]}>
                  <VStack
                    alignment="leading"
                    spacing={4}
                    modifiers={[contentShape(shapes.rectangle()), padding({ vertical: 2 })]}>
                    <UIText modifiers={[foregroundStyle(MUTED), font({ size: 12 })]}>
                      {timeOf(segment.capturedAt)}
                    </UIText>
                    {/* Named on both branches — an undefined colour renders flat black in
                        RN, which vanishes in dark mode. */}
                    <UIText modifiers={[foregroundStyle(fg), font({ size: 16 }), lineLimit(6)]}>
                      {segment.transcript}
                    </UIText>
                  </VStack>
                </Button>
              ))}
            </Section>

            {day.isError ? (
              <Section>
                {/* Never `?? []` an error into an empty state — "you said nothing today"
                    is a lie that sends people hunting for a bug that isn't there. */}
                <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
                  {"Couldn't load today's journal. Pull to try again."}
                </UIText>
              </Section>
            ) : null}
          </List>
        </Host>

        {/* Absolute, not a sibling in the column: a second `flex: 1` view here splits the
            screen with the Host and leaves the list occupying half of it. */}
        {day.isLoading ? (
          <View style={StyleSheet.absoluteFill} pointerEvents="none">
            <View style={[layout.flex1, { justifyContent: 'center' }]}>
              <ActivityIndicator />
            </View>
          </View>
        ) : null}
      </View>
    </>
  );
}
