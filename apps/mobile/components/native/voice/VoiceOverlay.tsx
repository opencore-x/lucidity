import * as React from 'react';
import { Modal, View, Pressable, StyleSheet, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, HStack, VStack, Image, Button, Spacer, Text } from '@expo/ui/swift-ui';
import {
  frame,
  glassEffect,
  shapes,
  contentShape,
  onTapGesture,
  font,
  foregroundStyle,
  lineLimit,
  multilineTextAlignment,
  truncationMode,
  padding,
  opacity,
  animation,
  Animation,
} from '@/lib/ui/modifiers';
import { RecordingWaveform, VOICE_BOX } from '../LucidComposer';
import { BottomGlow, type GlowState } from './BottomGlow';
import { VoiceScrim } from './VoiceScrim';
import { ACCENT, MUTED, useThinkingWord } from '../lucidChat';
import { useLucid } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useEnvStore } from '@/stores/envStore';
import { useVoiceOverlayStore } from '@/stores/voiceOverlayStore';
import { useColorScheme } from '@/hooks/useColorScheme';

const EMPTY_MESSAGES: never[] = [];
/** How tall the frosted band is. Deep enough to swallow the tab bar and the row of content just
 *  above it, which is what the waveform was previously drawing over. */
const SCRIM_HEIGHT = 560;
/** Gap under the controls row. The scrim hides the tab bar, so the dock only has to clear the
 *  home indicator rather than the bar. */
const DOCK_GAP = 12;
/** How many spoken lines stay on screen before the oldest scrolls off. */
const CAPTION_LINES = 3;

/**
 * The global voice overlay (#326) — Lucid summoned over whatever screen you're on.
 *
 * A `transparent` RN `Modal` rather than an absolutely-positioned view, because the glow has to
 * rise **over** the native tab bar. Nothing else in the app overlays that bar — `Toast` explicitly
 * routes around it — and an RN view mounted in the same window is not guaranteed to draw above a
 * UIKit tab bar. A Modal is a separate `UIWindow` on iOS, so it genuinely covers everything.
 *
 * The screen behind stays visible: no dimming backdrop, only the glow. That's what makes this feel
 * like Lucid arrived *on* your page rather than replacing it.
 */
export function VoiceOverlay() {
  const open = useVoiceOverlayStore((s) => s.voiceOpen);
  const closeVoice = useVoiceOverlayStore((s) => s.closeVoice);
  const openSheet = useVoiceOverlayStore((s) => s.openSheet);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();

  const { sessions, ask, stop } = useLucid();
  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');

  const voiceMode = useEnvStore((s) => s.voiceMode);
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });

  // Same wiring the Ask screen used, moved wholesale: a spoken turn flags its reply to be spoken
  // back, and starting to talk again silences whatever Lucid is currently saying.
  const voice = useVoiceInput({
    enabled: voiceMode,
    onFinal: (t) => {
      speakNextRef.current = true;
      ask(t, { spoken: true });
    },
    onRecordingStart: () => {
      speak.stop(); // barge-in: silence an auto-spoken reply…
      void stopAloud(); // …and a manual long-press "Speak" too
    },
  });

  React.useEffect(() => {
    if (voice.error) Alert.alert('Voice', voice.error);
  }, [voice.error]);

  // Opening the overlay starts listening immediately — the tap that summoned Lucid is the same
  // tap that should open the mic. Waiting for a second tap on the waveform would make the FAB a
  // door rather than a microphone.
  const openRef = React.useRef(false);
  React.useEffect(() => {
    if (open && !openRef.current) voice.openSession();
    openRef.current = open;
  }, [open, voice]);

  /**
   * Tapping outside means "I'm done" — so it stops everything rather than just hiding the UI.
   * Leaving a turn streaming or a reply talking behind a closed overlay would be audio with no
   * visible way to stop it. `stopAloud` (rather than silencing the engine directly) also drains
   * useSpeakReply's queue, or the next sentence pumps straight back out.
   *
   * `closeVoice()` goes FIRST and deliberately so: if any part of the teardown throws, the
   * overlay must still come down. A stranded Modal isn't a cosmetic failure — its full-screen
   * backdrop swallows every touch and the whole app reads as frozen.
   */
  const dismiss = React.useCallback(() => {
    closeVoice();
    void stopAloud();
    speak.stop();
    if (sending) stop('');
    voice.closeSession();
  }, [speak, sending, stop, voice, closeVoice]);

  /**
   * Switch from listening to reading.
   *
   * The sheet is presented only once this Modal is *fully* gone, via `onDismiss`. Presenting a
   * SwiftUI sheet while an RN Modal is still on screen — or mid-dismissal — is what hung the app:
   * they're separate window-level presentations, and UIKit will not present onto a controller
   * that is still going away. Setting both flags in one render isn't enough; the dismissal has to
   * have finished.
   *
   * Speech stops (you asked to read, not listen) but the turn is left running — it keeps
   * streaming into the transcript you're about to look at.
   */
  const pendingSheet = React.useRef(false);
  const showTranscript = React.useCallback(() => {
    pendingSheet.current = true;
    closeVoice();
    void stopAloud();
    speak.stop();
    voice.closeSession();
  }, [speak, voice, closeVoice]);

  const onModalDismiss = React.useCallback(() => {
    if (!pendingSheet.current) return;
    pendingSheet.current = false;
    openSheet();
  }, [openSheet]);

  // What Lucid is saying back, as it streams. Shown the moment any of it exists, which is what
  // closes the silent gap: the answer appears on screen well before Kokoro has synthesised a
  // single word of it.
  const reply = React.useMemo(() => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m?.role === 'lucid') return m.text?.trim() ?? '';
    }
    return '';
  }, [messages]);

  // Same rule the transcript uses: cycle a word only until the reply has actual body, then get
  // out of the way and let the words themselves be the feedback.
  const thinkingWord = useThinkingWord(sending || speak.preparing);

  /**
   * One line above the waveform, covering every stage between "you stopped talking" and "Lucid
   * starts speaking" — which used to be several seconds of nothing at all.
   *
   * While Lucid is speaking it shows the sentence being spoken, so the line is paced by the voice
   * rather than by a timer. That's why it isn't a marquee: a marquee scrolls at a fixed speed that
   * matches neither your reading nor the speech, and it can't scroll text that is still streaming
   * in. Before speech starts, the same line shows the tail of the arriving reply.
   */
  /**
   * The last few spoken sentences, newest last, so the caption reads as lines being written and
   * pushed up rather than one line being replaced. Each is appended the moment its audio starts,
   * which is what keeps it level with the voice.
   */
  const [spoken, setSpoken] = React.useState<string[]>([]);
  React.useEffect(() => {
    const line = speak.utterance;
    if (!line) return;
    setSpoken((prev) => (prev[prev.length - 1] === line ? prev : [...prev, line].slice(-CAPTION_LINES)));
  }, [speak.utterance]);

  // A fresh session starts from a blank caption rather than the tail of the last conversation.
  React.useEffect(() => {
    if (voice.recording) setSpoken([]);
  }, [voice.recording]);

  const speakingNow = spoken.length > 0 && (speak.speaking || !!speak.utterance);
  // Before any audio starts there's nothing to caption, so the line reports the stage instead.
  // Crucially this covers `preparing` too: the reply has finished streaming but Kokoro is still
  // synthesising, which used to show nothing at all — several silent seconds reading as a stall.
  // The reply text is deliberately NOT shown here; racing ahead of the voice is what it looked
  // like before, and the point of the caption is that it keeps step with what you're hearing.
  const pending =
    voice.stopping ? 'Transcribing…' : sending || speak.preparing ? `${thinkingWord}…` : '';

  // `preparing` belongs with thinking, not idle. Without it the glow faded out in the window
  // between the reply landing and the audio starting — the one moment the user most needs to see
  // that something is still happening.
  const state: GlowState = voice.recording
    ? 'listening'
    : sending || voice.stopping || speak.preparing
      ? 'thinking'
      : speak.speaking
        ? 'speaking'
        : 'idle';

  return (
    <Modal
      transparent
      visible={open}
      animationType="fade"
      onRequestClose={dismiss}
      onDismiss={onModalDismiss}>
      {/* The backdrop is a SIBLING of the content, never a wrapper. A Pressable wrapping the
          waveform would claim the touch responder and swallow its tap — the same trap documented
          on RoomDiagnostics' sheet. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} />
      {/* Frost first, then glow: a BlurView only blurs what's rendered BEHIND it, so this order
          softens the app underneath while leaving the glow and waveform crisp on top. */}
      <VoiceScrim height={SCRIM_HEIGHT} scheme={scheme} />
      <BottomGlow state={state} />
      <View
        pointerEvents="box-none"
        style={[styles.dock, { paddingBottom: insets.bottom + DOCK_GAP }]}>
        {/* Explicit width, not `matchContents`: a content-sized Host collapses the waveform's
            `frame(maxWidth: Infinity)` to its intrinsic width, which left the bars bunched
            mid-screen instead of spanning the row. */}
        {speakingNow || pending ? (
          <Host style={styles.status} colorScheme={scheme}>
            <VStack spacing={2} modifiers={[padding({ horizontal: 28 })]}>
              {speakingNow ? (
                spoken.map((line, i) => (
                  <Text
                    key={`${i}-${line.slice(0, 24)}`}
                    modifiers={[
                      font({ size: 16 }),
                      // Older lines recede as they're pushed up, so the newest — the one being
                      // spoken right now — is always the one your eye lands on.
                      opacity(i === spoken.length - 1 ? 1 : 0.35 + i * 0.15),
                      foregroundStyle({ type: 'hierarchical', style: 'primary' }),
                      // The newest line is the one being spoken and the one you're reading, so
                      // let it wrap rather than swallowing the end in an ellipsis. Older lines
                      // stay single so the stack keeps a predictable height.
                      lineLimit(i === spoken.length - 1 ? 2 : 1),
                      truncationMode('tail'),
                      multilineTextAlignment('center'),
                      // Keyed on the line's position, which shifts as each new line pushes the
                      // stack up — that's the change worth animating. (`animation` takes a
                      // number/bool, not the text.)
                      animation(Animation.easeOut({ duration: 0.28 }), i),
                    ]}>
                    {line}
                  </Text>
                ))
              ) : (
                <Text
                  modifiers={[
                    font({ size: 16 }),
                    foregroundStyle(MUTED),
                    lineLimit(1),
                    multilineTextAlignment('center'),
                  ]}>
                  {pending}
                </Text>
              )}
            </VStack>
          </Host>
        ) : null}
        <Host style={styles.wave} colorScheme={scheme}>
          {/* Keyed on `active` so flipping it REMOUNTS the bars. A SwiftUI `repeatForever`
              animation doesn't reliably stop when the value driving it goes false — the bars
              kept travelling after a tap to stop. The composer sidesteps this by unmounting the
              waveform outright while transcribing (LucidComposer:379); here it stays on screen
              between turns, so it has to actually settle. */}
          <RecordingWaveform
            key={voice.recording ? 'live' : 'idle'}
            color={voice.recording ? ACCENT : MUTED}
            active={voice.recording}
            onPress={voice.toggle}
          />
        </Host>
        <Host style={styles.controls} colorScheme={scheme}>
          <HStack spacing={14}>
            <Spacer />
            <RoundButton systemName="text.alignleft" onPress={showTranscript} />
            <RoundButton systemName="xmark" onPress={dismiss} />
            <Spacer />
          </HStack>
        </Host>
      </View>
    </Modal>
  );
}

/** Glass circle matching the chat fabs, at the smaller size a secondary control wants. */
function RoundButton({
  systemName,
  onPress,
}: {
  systemName: React.ComponentProps<typeof Image>['systemName'];
  onPress: () => void;
}) {
  return (
    <Button onPress={onPress}>
      <Image
        systemName={systemName}
        size={18}
        color={MUTED}
        modifiers={[
          frame({ width: 44, height: 44 }),
          glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'circle' }),
          contentShape(shapes.circle()),
          onTapGesture(onPress),
        ]}
      />
    </Button>
  );
}

const styles = StyleSheet.create({
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 16 },
  // The waveform is the one thing here you tap deliberately, so it gets the full row as a target —
  // a near-miss shouldn't cancel the session mid-thought, the way the composer's card swallows
  // taps during a session.
  // Three lines plus their spacing, with room for the newest to run to two. Fixed so the dock
  // doesn't jump as lines accumulate.
  status: { width: '100%', height: 88, justifyContent: 'flex-end' },
  wave: { width: '100%', height: VOICE_BOX, paddingHorizontal: 20 },
  controls: { width: '100%', height: 52 },
});
