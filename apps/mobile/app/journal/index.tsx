import * as React from 'react';
import { Alert, Platform } from 'react-native';
import { Stack, useRouter } from 'expo-router';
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
  listSectionMargins,
  foregroundStyle,
  font,
  buttonStyle,
  lineLimit,
  truncationMode,
  contentShape,
  shapes,
  disabled,
} from '@/lib/ui/modifiers';
import { LARGE_TITLE_CONTENT_GAP } from '@/lib/headerConfig';
import { useCollapsingTitle } from '@/lib/collapsingTitle';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useEnvStore } from '@/stores/envStore';
import {
  useJournalCapture,
  useJournalDay,
  useJournalDays,
  useDeleteSegment,
} from '@/hooks/useJournal';
import { SegmentRow } from '@/components/native/journal/SegmentRow';
import { useCorrectPrompt } from '@/components/native/journal/useCorrectPrompt';
import { usePendingProposals } from '@/hooks/useProposals';
import { localDateOf } from '@/lib/localDate';
import { dayLabel, daySubtitle } from '@/lib/journalDates';
import { useJournalStorage } from '@/hooks/useJournalStorage';
import { fileJournalQueueStore } from '@/lib/journalQueueStore';
import { usePreventRemove } from 'expo-router/react-navigation';

const MUTED = '#8E8E93';
const BLUE = '#0A84FF';
const RED = '#FF453A';

/**
 * How many lines of the live transcript stay on screen while you're talking.
 *
 * Paired with `truncationMode('head')` this is a teleprompter, not a truncation: the text
 * grows past the window and the OLDEST lines fall off the top, so the words you just said
 * are always the ones you can see. Left unbounded it pushed itself off the bottom of the
 * screen and then clipped its own tail — which meant the one thing you actually needed to
 * check, whether it heard you correctly, was the part being hidden.
 */
const LIVE_LINES = 5;

/** Module scope: a clock read inside the component reads as impure to the React Compiler,
 *  and this only ever runs from a capture callback. */
function msSince(start: Date): number {
  return Math.max(0, new Date().getTime() - start.getTime());
}

/**
 * Voice journal (#368).
 *
 * Lives at the root of the stack rather than inside a tab group, for the reason
 * `app/chat/[id].tsx` gives: a screen whose whole job is a capture control shouldn't be
 * arguing with the tab bar over the bottom of the screen.
 *
 * The design constraint is the car. Nothing here should need reading — one target, one tap
 * to start, one tap to stop, and the words are safe the moment they're transcribed whether
 * or not there's any signal.
 */
export default function JournalScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const fg = COLORS[scheme].foreground;
  const router = useRouter();

  const today = React.useMemo(() => localDateOf(new Date()), []);
  const {
    capture,
    flush,
    pending,
    failed,
    retry,
    error: captureError,
    ready,
    pinDestination,
  } = useJournalCapture();
  const storage = useJournalStorage();
  const [moving, setMoving] = React.useState(false);
  const [moveProgress, setMoveProgress] = React.useState('');
  usePreventRemove(failed.length > 0, () => {
    Alert.alert(
      'Keep your words open',
      'A capture has not been saved to disk. Free some space and use Retry before leaving Journal.'
    );
  });
  const move = async () => {
    setMoving(true);
    try {
      const pendingLegacy = (await fileJournalQueueStore.load()) ?? [];
      // The one-time move includes this phone's old unsent captures. Keep that
      // outbox until all records have been verified in the private vault.
      await storage.migrate(setMoveProgress, async (vault) => {
        for (const entry of pendingLegacy) await vault.capture(entry);
      });
      if (pendingLegacy.length) await fileJournalQueueStore.save([]);
      setMoveProgress('Journal is stored in your iCloud vault.');
      await days.refetch();
      await day.refetch();
    } catch (error) {
      setMoveProgress(
        error instanceof Error
          ? error.message
          : 'The move could not finish. Original records are preserved; retry when your vault is available.'
      );
    } finally {
      setMoving(false);
    }
  };
  const removeOriginals = async () => {
    try {
      const receipt = await storage.data?.vault?.verifyMigration(true);
      if (!receipt) return;
      Alert.alert(
        'Remove the old server copy?',
        `${receipt.files} migrated files are verified in iCloud. This removes your old Journal entries and Journal suggestions from Lucidity’s active database. Your vault and accepted tasks stay intact. Infrastructure backup retention is separate.`,
        [
          { text: 'Keep for now', style: 'cancel' },
          {
            text: 'Remove server copy',
            style: 'destructive',
            onPress: () => {
              void storage
                .removeOriginals()
                .catch((error) =>
                  Alert.alert(
                    'Originals retained',
                    error instanceof Error
                      ? error.message
                      : 'Verification could not finish. Try again.'
                  )
                );
            },
          },
        ]
      );
    } catch (error) {
      Alert.alert(
        'Originals retained',
        error instanceof Error ? error.message : 'Wait for the iCloud files to finish uploading.'
      );
    }
  };
  const day = useJournalDay(today);
  const days = useJournalDays();
  const remove = useDeleteSegment(today);
  const onCorrect = useCorrectPrompt(today);
  const proposals = usePendingProposals();
  const waiting = proposals.data?.length ?? 0;

  // Names the actual engine on the capture ('whisper-small', 'apple'), which is the first
  // thing worth knowing when re-reading a garbled day.
  const sttModelId = useEnvStore((st) => st.sttModelId);

  // Native `headerLargeTitle` handles the big title and its collapse — it works as long as
  // the Host is the screen's root view (an interposed RN <View> hides the SwiftUI scroll
  // view from react-native-screens, which is the whole of #190). What iOS does NOT draw for
  // us here is the small inline title, so the scroll-geometry hook still supplies that.
  const { scrollModifier, headerTitle } = useCollapsingTitle('Journal');

  const segmentStartRef = React.useRef<Date>(new Date());

  const voice = useVoiceInput({
    enabled: ready,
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
      }).catch(() => {});
    },
    onRecordingStart: () => {
      pinDestination();
      segmentStartRef.current = new Date();
    },
    rollOverAtCap: true,
  });

  const listening = voice.recording;
  const segments = day.data?.segments ?? [];
  const earlier = days.days.filter((d) => d.localDate !== today);

  const onToggle = React.useCallback(() => {
    if (!ready) return;
    if (voice.supported === false) {
      Alert.alert('Voice unavailable', 'Speech recognition is not available on this device.');
      return;
    }
    if (voice.open) voice.toggle();
    else voice.openSession();
  }, [voice, ready]);

  return (
    <>
      <Stack.Screen options={{ title: 'Journal', headerTitle }} />
      <Host style={{ flex: 1 }} colorScheme={scheme}>
        <List modifiers={[...(scrollModifier ? [scrollModifier] : []), listStyle('insetGrouped')]}>
          {!storage.ready ? (
            <Section
              title="Your private Journal"
              footer={
                <UIText>
                  {
                    'Moves your history, suggestions and this phone’s unsent captures into the Lucidity folder in iCloud Drive. New captures stay in your vault. Other Apple devices need the same iCloud account. Original hosted history is retained until verified removal.'
                  }
                </UIText>
              }>
              <Button
                onPress={() => void move()}
                modifiers={[
                  buttonStyle('plain'),
                  disabled(moving || !storage.data || Platform.OS !== 'ios'),
                ]}>
                <HStack spacing={12}>
                  <Image systemName="icloud" size={24} color={BLUE} />
                  <UIText modifiers={[foregroundStyle(BLUE)]}>
                    {moving
                      ? 'Moving Journal…'
                      : storage.private
                        ? 'Reconnect private Journal'
                        : 'Move Journal to iCloud'}
                  </UIText>
                </HStack>
              </Button>
              {moveProgress || storage.data?.unavailable || storage.error ? (
                <UIText modifiers={[foregroundStyle(MUTED)]}>
                  {moveProgress ||
                    storage.data?.unavailable ||
                    'Journal could not check its storage. Try again when connected.'}
                </UIText>
              ) : null}
              {storage.error ? (
                <Button onPress={() => void storage.refetch()} label="Retry connection" />
              ) : null}
              {Platform.OS !== 'ios' ? (
                <UIText>
                  Private Journal currently opens on Apple devices. Android access needs a separate
                  vault connection.
                </UIText>
              ) : null}
            </Section>
          ) : null}
          <Section
            modifiers={[listSectionMargins({ length: LARGE_TITLE_CONTENT_GAP, edges: 'top' })]}
            footer={
              <UIText>
                {pending > 0
                  ? `${pending} capture${pending === 1 ? '' : 's'} saved on this phone, waiting for your iCloud vault.`
                  : ready
                    ? 'Saved in your personal iCloud vault. AI uses your connected computer and provider; chat can pass through Lucidity. Tasks you choose to add are saved to Lucidity.'
                    : 'Move Journal to your vault to start recording.'}
              </UIText>
            }>
            <Button onPress={onToggle} modifiers={[buttonStyle('plain'), disabled(!ready)]}>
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

          {failed.map((item) => (
            <Section key={item.capture.id} title="Not saved yet">
              <UIText>{String(item.capture.transcript)}</UIText>
              <UIText>{item.message}</UIText>
              <Button onPress={() => void retry(item)} label="Retry saving" />
            </Section>
          ))}
          {captureError ? (
            <Section>
              <UIText modifiers={[foregroundStyle(RED)]}>{captureError}</UIText>
              <Button onPress={() => void flush()} label="Retry vault save" />
            </Section>
          ) : null}
          {storage.data?.vault?.getSnapshot().pending ? (
            <Section>
              <UIText>
                Older entries are still downloading. The timeline and search may be incomplete.
              </UIText>
            </Section>
          ) : null}
          {storage.ready && !storage.data?.status.hostedPurgedAt ? (
            <Section
              footer={
                <UIText>
                  Your old server copy is retained for migration recovery. Remove it after iCloud
                  has finished uploading the verified files.
                </UIText>
              }>
              <Button
                onPress={() => void removeOriginals()}
                label="Remove old server copy"
                role="destructive"
              />
            </Section>
          ) : null}

          {voice.partial ? (
            <Section title="Saying">
              {/* Head truncation, so a long dictation drops its OLDEST lines and the words
                    you just spoke stay on screen. See LIVE_LINES. */}
              <UIText
                modifiers={[
                  foregroundStyle(fg),
                  font({ size: 16 }),
                  lineLimit(LIVE_LINES),
                  truncationMode('head'),
                ]}>
                {voice.partial}
              </UIText>
            </Section>
          ) : null}

          <Section
            title="Today"
            footer={
              segments.length === 0 && !day.isLoading && !day.isError && storage.ready ? (
                <UIText>{'Nothing yet today.'}</UIText>
              ) : undefined
            }>
            {segments.map((segment) => (
              <SegmentRow
                key={segment.id}
                segment={segment}
                scheme={scheme}
                onDelete={(s) => remove.mutate(s.id)}
                onCorrect={onCorrect}
              />
            ))}
          </Section>

          {earlier.length > 0 ? (
            <Section title="Earlier">
              {earlier.map((d) => (
                <Button
                  key={d.id}
                  onPress={() => router.push(`/journal/${d.localDate}`)}
                  modifiers={[buttonStyle('plain')]}>
                  <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                    <VStack alignment="leading" spacing={3}>
                      <UIText
                        modifiers={[foregroundStyle(fg), font({ size: 16, weight: 'semibold' })]}>
                        {dayLabel(d.localDate, today)}
                      </UIText>
                      <UIText
                        modifiers={[foregroundStyle(MUTED), font({ size: 13 }), lineLimit(2)]}>
                        {d.preview || daySubtitle(d.segmentCount, d.totalDurationMs)}
                      </UIText>
                    </VStack>
                    <Spacer />
                    <Image
                      systemName="chevron.right"
                      size={13}
                      color={scheme === 'dark' ? '#5B5B5F' : '#C7C7CC'}
                    />
                  </HStack>
                </Button>
              ))}

              {/* Explicit rather than scroll-triggered: `List` here is a SwiftUI list
                    inside a Host, so there is no onEndReached to hang a fetch on, and a
                    button that says what it will do beats a spinner that appears when you
                    scroll too far. */}
              {days.hasNextPage ? (
                <Button
                  onPress={() => void days.fetchNextPage()}
                  modifiers={[buttonStyle('plain'), disabled(days.isFetchingNextPage)]}>
                  <HStack modifiers={[contentShape(shapes.rectangle())]}>
                    <UIText modifiers={[foregroundStyle(MUTED), font({ size: 14 })]}>
                      {days.isFetchingNextPage ? 'Loading…' : 'Show earlier days'}
                    </UIText>
                    <Spacer />
                  </HStack>
                </Button>
              ) : null}
            </Section>
          ) : null}

          {waiting > 0 ? (
            // Only shown when there is something to decide. A permanent entry point to an
            // empty queue trains people to ignore it, which is the same way the queue dies
            // as being asked about thirty obvious links a week.
            <Section>
              <Button onPress={() => router.push('/review')} modifiers={[buttonStyle('plain')]}>
                <HStack spacing={12} modifiers={[contentShape(shapes.rectangle())]}>
                  <UIText modifiers={[foregroundStyle(fg), font({ size: 16 })]}>
                    {waiting === 1 ? '1 thing to review' : `${waiting} things to review`}
                  </UIText>
                  <Spacer />
                  <Image
                    systemName="chevron.right"
                    size={13}
                    color={scheme === 'dark' ? '#5B5B5F' : '#C7C7CC'}
                  />
                </HStack>
              </Button>
            </Section>
          ) : null}

          {days.isError ? (
            <Section>
              {/* Same rule as the day below: a failed fetch must not render as "you have
                    no earlier days". */}
              <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
                {"Couldn't load your earlier days."}
              </UIText>
            </Section>
          ) : null}

          {day.isError ? (
            <Section>
              {/* Never `?? []` an error into an empty state — "you said nothing today" is a
                    lie that sends people hunting for a bug that isn't there. */}
              <UIText modifiers={[foregroundStyle(RED), font({ size: 14 })]}>
                {"Couldn't load today's journal."}
              </UIText>
            </Section>
          ) : null}
        </List>
      </Host>
    </>
  );
}
