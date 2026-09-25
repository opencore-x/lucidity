import { stoppableTurn } from '@/lib/chat-transcript';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { claudeModelLabel } from '@lucidity/shared';
import { useComputerAvailability } from '@/stores/computerStore';
import { useRouter } from 'expo-router';
import * as React from 'react';
import { Alert, Modal, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import Animated, {
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withTiming,
  cancelAnimation,
} from 'react-native-reanimated';

import { SfIcon } from '@/lib/icons/sfToLucide';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useLucid } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useEnvStore } from '@/stores/envStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useVoiceOverlayStore } from '@/stores/voiceOverlayStore';
import { useActStore } from '@/stores/actStore';
// Neutral module with no twin of its own, so importing it from a `.android.tsx` file is safe.
// `../lucidChat` is not, and would drag the whole SwiftUI chat surface in behind it.
import { useThinkingWord } from '../lucidChatShared';
import { AndroidWaveform } from './AndroidWaveform';
import { BottomGlow, type GlowState } from './BottomGlow';

const EMPTY_MESSAGES: never[] = [];
const EMPTY_LINES: never[] = [];
const noop = () => {};
/** Gap under the controls row, above the gesture bar. */
const DOCK_GAP = 12;
/** How many caption lines stay on screen before the oldest scrolls off. */
const CAPTION_LINES = 3;
/** Roughly how many characters fit on one caption line at size 16 in the band's width. Only used
 *  to group the live transcript; deliberately an underestimate, see {@link transcriptLines}. */
const CAPTION_CHARS_PER_LINE = 34;
/** Material's standard scrim: black at 32%. */
const SCRIM = 'rgba(0,0,0,0.4)';

/**
 * Group the live transcript into caption lines, oldest first, keeping only the last few.
 *
 * Packed by hand rather than handed to the text wrapper for two reasons, both the same as on iOS.
 * The opacity ramp in {@link CaptionLines} only means something if each line is a time-ordered
 * group of words, which is what packing gives us and what wrapping a single blob would not. And
 * only the last line is allowed to wrap: the ones above it are one line each, so a line that
 * overshoots gets ellipsised, which would swallow words you just said. Hence the conservative
 * width. Too narrow costs a little whitespace, too wide costs text.
 */
function transcriptLines(partial: string): string[] {
  const words = partial.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (line && next.length > CAPTION_CHARS_PER_LINE) {
      lines.push(line);
      line = word;
    } else {
      line = next;
    }
  }
  if (line) lines.push(line);
  return lines.slice(-CAPTION_LINES);
}

/**
 * The caption band above the waveform.
 *
 * Shared by both directions of the conversation: Lucid's sentences as they're spoken, and your own
 * words as they're transcribed. Same treatment either way, oldest at the top and dimmed, newest at
 * the bottom at full strength, because in both cases the bottom line is what is happening right
 * now and the one your eye should land on.
 *
 * The iOS version animates each line's arrival through a SwiftUI `animation` keyed on its
 * position. Nothing equivalent is drawn here: `LayoutAnimation` is the RN answer and it applies to
 * the whole tree rather than to one stack, and a per-line entering animation on a list that is
 * rewritten several times a second (a live partial) reads as flicker rather than as motion. The
 * opacity ramp carries the ordering on its own.
 */
function CaptionLines({
  lines,
  color,
  live = false,
}: {
  lines: string[];
  color: string;
  live?: boolean;
}) {
  return (
    <View style={styles.status} pointerEvents="none">
      {lines.map((line, i) => {
        const newest = i === lines.length - 1;
        return (
          <Text
            // A spoken line is a finished sentence, so keying on its text is stable as the stack
            // shifts up. A live line is rewritten on every partial, so index keys let React update
            // the text in place instead of remounting the row several times a second.
            key={live ? `live-${i}` : `${i}-${line.slice(0, 24)}`}
            numberOfLines={newest ? 2 : 1}
            ellipsizeMode="tail"
            style={[styles.captionLine, { color, opacity: newest ? 1 : 0.35 + i * 0.15 }]}>
            {line}
          </Text>
        );
      })}
    </View>
  );
}

/**
 * Material's indeterminate linear progress, on the screen's bottom edge while Lucid is thinking.
 *
 * Stands in for the iOS overlay's `ChatBeam` (a Skia travelling beam with a bloom), which is the
 * kind of thing rule 7 means by a SwiftUI impression: on Android the honest signal that something
 * unbounded is running is a progress indicator, and Material has exactly one for it. Mount and
 * unmount rather than leaving it running at zero opacity, so an idle overlay costs no frames.
 */
function ThinkingLine({ active, color }: { active: boolean; color: string }) {
  const { width } = useWindowDimensions();
  const x = useSharedValue(-width);
  const reduced = useReducedMotion();

  React.useEffect(() => {
    if (!active || reduced) return;
    x.value = -width;
    x.value = withRepeat(
      withTiming(width, { duration: 1400, easing: Easing.inOut(Easing.quad) }),
      -1,
      false
    );
    return () => cancelAnimation(x);
  }, [active, reduced, width, x]);

  const style = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }] }));
  if (!active) return null;
  // Reduced motion keeps the bar as a static tint rather than a travelling segment: it still says
  // "busy", it just doesn't move.
  return (
    <View style={[styles.progressTrack, { backgroundColor: `${color}33` }]} pointerEvents="none">
      {reduced ? null : (
        <Animated.View
          style={[styles.progressBar, { width: width * 0.4, backgroundColor: color }, style]}
        />
      )}
    </View>
  );
}

/** A Material filled-tonal icon button, the secondary control the iOS overlay draws as glass. */
function RoundButton({
  systemName,
  label,
  onPress,
  scheme,
}: {
  systemName: string;
  label: string;
  onPress: () => void;
  scheme: 'dark' | 'light';
}) {
  const s = SURFACES[scheme];
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={label}
      android_ripple={{ color: '#8E8E9333', borderless: true, radius: 22 }}
      hitSlop={8}
      style={[styles.roundButton, { backgroundColor: s.cardRaised }]}>
      <SfIcon name={systemName} size={18} color={s.foreground} />
    </Pressable>
  );
}

/** How long a turn may sit "thinking" before we nudge about the model. A voice conversation on a
 *  fast model rarely reaches this; when it does, the user is almost certainly on a heavy coding
 *  model that doesn't belong in a spoken back-and-forth. */
const SLOW_THINKING_MS = 60_000;
/** The one model alias that's already fast enough for voice, so there's no switch to offer. */
const FAST_VOICE_MODEL = 'haiku';

/**
 * The global voice overlay (#326) on Android: Lucid summoned over whatever screen you're on.
 *
 * This file returned `null` until Android had a speech engine, which made the tab bar's Lucid
 * capsule a button that did nothing. It has one now, and it is not a port of the SwiftUI file so
 * much as the same four states drawn with the platform's own parts. `lib/voice/stt` hands Android
 * `android.speech.SpeechRecognizer` (the class was called `AppleStt` and the name was most of why
 * nobody wired it up), and `lib/voice/tts` hands it `expo-speech`.
 *
 * A transparent RN `Modal`, matching iOS, and for a reason that holds here too: the overlay has to
 * cover the tab bar, and a `Modal` is its own window rather than a view in the same tree. It is
 * also what keeps the trap `stores/voiceOverlayStore` documents out of reach. That trap is a
 * full-screen dismiss backdrop left mounted after the surface it belonged to closed: the app then
 * renders perfectly and responds to nothing, which reads as a freeze rather than as a stray view.
 * The backdrop below only exists inside `visible={open}`, so it cannot outlive the overlay, and
 * `dismiss` closes the store FIRST so no teardown failure can strand it.
 *
 * What Android does not do, deliberately: the iOS overlay routes "raise a ticket for four LED
 * bulbs" into the procurement card instead of into a chat turn. That card is
 * `GlobalRequestSheet.android.tsx`, which is still a `return null` placeholder, so detecting the
 * intent here would swallow the sentence and show nothing at all. Every spoken turn goes to Lucid
 * until that sheet is real; the shortcut belongs back here on the day it is.
 */
export function VoiceOverlay() {
  const { sessions, ask, stop, providerOf } = useLucid();
  const availability = useComputerAvailability('ask', providerOf(''));
  const router = useRouter();
  const open = useVoiceOverlayStore((s) => s.voiceOpen);
  const closeVoice = useVoiceOverlayStore((s) => s.closeVoice);
  const openSheet = useVoiceOverlayStore((s) => s.openSheet);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const surfaces = SURFACES[scheme];
  const accent = ANDROID_ACCENT[scheme];
  const insets = useSafeAreaInsets();

  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = !!stoppableTurn(messages);

  const voiceMode = useEnvStore((s) => s.voiceMode);
  const setVoiceTarget = useEnvStore((s) => s.setVoiceTarget);

  // Same wiring as iOS: a spoken turn flags its reply to be spoken back, and starting to talk
  // again silences whatever Lucid is currently saying.
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });

  const handleFinal = React.useCallback(
    (t: string) => {
      speakNextRef.current = true;
      ask(t, { spoken: true });
    },
    [ask]
  );

  const voice = useVoiceInput({
    enabled: voiceMode,
    onFinal: handleFinal,
    onRecordingStart: () => {
      speak.stop(); // barge-in: silence an auto-spoken reply…
      void stopAloud(); // …and a manual long-press "Speak" too
    },
  });

  React.useEffect(() => {
    if (voice.error) Alert.alert('Voice', voice.error);
  }, [voice.error]);

  // Opening the overlay starts listening immediately: the tap that summoned Lucid is the same tap
  // that should open the mic. Waiting for a second tap on the waveform would make the capsule a
  // door rather than a microphone.
  //
  // Held until `supported` is actually TRUE rather than fired on open, which is not just an
  // optimisation. `supported` is null for the first moment (the availability check is async), and
  // opening a capture against an engine that turns out to be unavailable surfaces
  // `useVoiceInput`'s pre-flight message, which reads "download a model in Settings, or switch to
  // Apple", three things that do not exist on Android. Waiting means the honest caption below
  // gets to say what is actually wrong instead.
  const openedRef = React.useRef(false);
  React.useEffect(() => {
    if (!open) {
      openedRef.current = false;
      return;
    }
    if (openedRef.current) return;
    // Words the Act pill couldn't act on are this turn: send them rather than listen.
    const handed = useVoiceOverlayStore.getState().takePendingAsk();
    if (handed) {
      openedRef.current = true;
      speakNextRef.current = true;
      ask(handed, { spoken: true });
      return;
    }
    if (voice.supported !== true) return;
    openedRef.current = true;
    voice.openSession();
  }, [open, voice, ask]);

  /**
   * Tapping outside means "I'm done", so it stops everything rather than just hiding the UI.
   * Leaving a turn streaming or a reply talking behind a closed overlay would be audio with no
   * visible way to stop it. `stopAloud` (rather than silencing the engine directly) also drains
   * `useSpeakReply`'s queue, or the next sentence pumps straight back out.
   *
   * `closeVoice()` goes FIRST and deliberately so: if any part of the teardown throws, the overlay
   * must still come down. See the note on the trap at the top of this file.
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
   * `openSheet()` clears `voiceOpen` itself, so the two surfaces are never up together. iOS has to
   * wait for the Modal's `onDismiss` before presenting the sheet, because UIKit will not present
   * onto a controller that is still going away; `onDismiss` is an iOS-only prop and there is no
   * equivalent constraint here, so this is one call.
   *
   * Speech stops (you asked to read, not listen) but the turn is left running: it keeps streaming
   * into the transcript you're about to look at.
   */
  /** Act instead: close this overlay (and its mic) completely, then open the Act pill listening. */
  const switchToAct = React.useCallback(() => {
    setVoiceTarget('act');
    dismiss();
    setTimeout(() => useActStore.getState().press(), 300);
  }, [setVoiceTarget, dismiss]);

  const showTranscript = React.useCallback(() => {
    openSheet();
    void stopAloud();
    speak.stop();
    voice.closeSession();
  }, [speak, voice, openSheet]);

  // Same rule the transcript uses: cycle a word only until the reply has actual body, then get out
  // of the way and let the words themselves be the feedback.
  const thinkingWord = useThinkingWord(sending || speak.preparing);

  /**
   * The last few spoken sentences, newest last, so the caption reads as lines being written and
   * pushed up rather than one line being replaced. Each is appended the moment its audio starts,
   * which is what keeps it level with the voice.
   */
  const [spoken, setSpoken] = React.useState<string[]>([]);
  React.useEffect(() => {
    const line = speak.utterance;
    if (!line) return;
    setSpoken((prev) =>
      prev[prev.length - 1] === line ? prev : [...prev, line].slice(-CAPTION_LINES)
    );
  }, [speak.utterance]);

  // A fresh session starts from a blank caption rather than the tail of the last conversation.
  React.useEffect(() => {
    if (voice.recording) setSpoken([]);
  }, [voice.recording]);

  const speakingNow = spoken.length > 0 && (speak.speaking || !!speak.utterance);

  /**
   * No recogniser on this phone at all.
   *
   * `isRecognitionAvailable()` is false when nothing on the device provides Android's
   * `RecognitionService`, which is rarer than it sounds on a real handset (Google's app carries
   * one) and common on an emulator image without Play Services. Worth naming rather than leaving
   * as a mic that swallows every tap, and worth naming HERE: the overlay is the only place the
   * user finds out, since the tab capsule looks identical either way.
   */
  const unsupported = voice.supported === false;

  // Your own words, live, in the same band Lucid's replies use. Held through `stopping` as well as
  // `recording` so the text doesn't blink out the instant you stop talking: `partial` clears itself
  // once the turn commits, which is the right moment for the band to go quiet.
  const heard = voice.recording || voice.stopping ? transcriptLines(voice.partial) : EMPTY_LINES;
  // Before any audio starts there's nothing to caption, so the line reports the stage instead.
  // Crucially this covers `preparing` too: the reply has finished streaming but the voice engine
  // hasn't started, which used to show nothing at all and read as a stall.
  const pending = voice.stopping
    ? 'Transcribing…'
    : sending || speak.preparing
      ? `${thinkingWord}…`
      : '';

  // `preparing` belongs with thinking, not idle. Without it the glow faded out in the window
  // between the reply landing and the audio starting, the one moment the user most needs to see
  // that something is still happening.
  // `opening` reads as 'thinking' rather than 'listening': the mic isn't open yet, and nothing said
  // during it is captured, so showing the listening state would invite you to talk into a dead mic.
  const state: GlowState = voice.recording
    ? 'listening'
    : voice.opening || sending || voice.stopping || speak.preparing
      ? 'thinking'
      : speak.speaking
        ? 'speaking'
        : 'idle';

  // The single instruction line under the waveform, telling you what a tap does right now. The
  // waveform is a bare tap target with no chrome, so this is the only thing naming the gesture.
  const caption = unsupported
    ? 'Speech recognition unavailable'
    : voice.opening
      ? 'Getting ready…'
      : state === 'idle'
        ? 'Tap to speak'
        : state === 'listening'
          ? 'Listening… tap to send'
          : state === 'speaking'
            ? 'Tap to interrupt'
            : pending || 'Thinking…'; // thinking (incl. "Transcribing…")

  // Slow-turn model nudge. Opus-on-xhigh is right for coding and wrong for a spoken back-and-forth,
  // but the user can't see which model voice is on, so if a turn drags, say so. When they're
  // already on a fast model there's nothing to switch to; we just set expectations, once.
  const chatModel = useDaemonConfigStore((s) => s.config?.chatModel);
  const slowNudgeSeen = useEnvStore((s) => s.slowVoiceNudgeSeen);
  const setSlowNudgeSeen = useEnvStore((s) => s.setSlowVoiceNudgeSeen);
  const onFastModel = !chatModel || chatModel === FAST_VOICE_MODEL;

  // Arm a one-shot timer while thinking; if the turn is still thinking when it fires, the nudge
  // shows. Resets the moment we leave the thinking state, so a normal quick turn never trips it.
  const [thinkingSlow, setThinkingSlow] = React.useState(false);
  React.useEffect(() => {
    if (state !== 'thinking') {
      setThinkingSlow(false);
      return;
    }
    const t = setTimeout(() => setThinkingSlow(true), SLOW_THINKING_MS);
    return () => clearTimeout(t);
  }, [state]);

  const showSwitchNudge = state === 'thinking' && thinkingSlow && !onFastModel;
  const showFastHint = state === 'thinking' && thinkingSlow && onFastModel && !slowNudgeSeen;

  // Mark the educational hint seen the first time it appears, so it only ever shows once.
  React.useEffect(() => {
    if (showFastHint) setSlowNudgeSeen(true);
  }, [showFastHint, setSlowNudgeSeen]);

  const switchToFastVoice = React.useCallback(() => {
    closeVoice();
    useModelSheetStore.getState().open('chat');
  }, [closeVoice]);

  return (
    <Modal
      transparent
      visible={open}
      animationType="fade"
      statusBarTranslucent
      navigationBarTranslucent
      onRequestClose={dismiss}>
      {/* The backdrop is a SIBLING of the content, never a wrapper. A Pressable wrapping the
          waveform would claim the touch responder and swallow its tap, the same trap documented on
          RoomDiagnostics' sheet. */}
      <Pressable
        style={[StyleSheet.absoluteFill, { backgroundColor: SCRIM }]}
        accessibilityRole="button"
        accessibilityLabel="Close voice"
        onPress={dismiss}
      />
      {/* The one thing carried over from the iOS overlay wholesale, because it is already plain RN
          (Reanimated + an SVG radial gradient) and it is what makes the four states legible at a
          glance. There is no glass under it here and none faked: the scrim above is Material's. */}
      <BottomGlow state={state} />
      <ThinkingLine active={state === 'thinking'} color={accent} />
      <View
        pointerEvents="box-none"
        style={[styles.dock, { paddingBottom: insets.bottom + DOCK_GAP }]}>
        <ModeToggle onAct={switchToAct} scheme={scheme} />
        {!availability.canSend ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              closeVoice();
              router.push('/connect-computer');
            }}
            style={{ padding: 20 }}>
            <Text selectable style={{ color: '#8E8E93', textAlign: 'center' }}>
              {availability.title}. {availability.detail}
            </Text>
          </Pressable>
        ) : null}
        {/* The band above the waveform: Lucid's spoken lines while it talks (paced by the voice),
            your own words while you talk, the slow-turn model nudge, or nothing. Its height is
            reserved even when empty so the waveform holds still between states rather than hopping
            up and down. Speaking is checked first because the two can briefly overlap on barge-in,
            and what Lucid is saying is the thing you're about to interrupt. */}
        {unsupported ? (
          <View style={styles.status} pointerEvents="none">
            <Text style={[styles.nudge, { color: surfaces.muted }]} numberOfLines={3}>
              This phone has no speech recognition service, so there is nothing to listen with.
              Installing Google’s Speech Services adds one.
            </Text>
          </View>
        ) : speakingNow ? (
          <CaptionLines lines={spoken} color={surfaces.foreground} />
        ) : heard.length > 0 ? (
          <CaptionLines lines={heard} color={surfaces.foreground} live />
        ) : showSwitchNudge ? (
          <View style={styles.status}>
            <Pressable
              onPress={switchToFastVoice}
              accessibilityRole="button"
              android_ripple={{ color: '#8E8E9333' }}
              style={styles.nudgeButton}>
              <Text style={[styles.nudge, { color: accent }]} numberOfLines={2}>
                {`Lucid’s on ${claudeModelLabel(chatModel!)}, review the voice model`}
              </Text>
            </Pressable>
          </View>
        ) : showFastHint ? (
          <View style={styles.status} pointerEvents="none">
            <Text style={[styles.nudge, { color: surfaces.muted }]} numberOfLines={2}>
              Even fast models take a moment to think before they answer.
            </Text>
          </View>
        ) : (
          <View style={styles.status} pointerEvents="none" />
        )}
        <AndroidWaveform
          color={voice.recording ? accent : surfaces.muted}
          active={voice.recording}
          // Inert rather than hidden when there is nothing to listen with: the strip is what names
          // this surface, and removing it would leave a caption floating over nothing.
          onPress={unsupported ? noop : voice.toggle}
        />
        {/* Bottom row: the two controls pushed to the screen's corners, with the state caption
            centred between them. The caption is the only thing naming what a waveform tap does in
            each state. */}
        <View style={styles.controls}>
          <RoundButton systemName="xmark" label="Close voice" onPress={dismiss} scheme={scheme} />
          <Text style={[styles.caption, { color: surfaces.muted }]} numberOfLines={1}>
            {caption}
          </Text>
          <RoundButton
            systemName="text.alignleft"
            label="Show the transcript"
            onPress={showTranscript}
            scheme={scheme}
          />
        </View>
      </View>
    </Modal>
  );
}

/** Ask talks with Lucid here; Act switches the Lucid button to the small Act pill. */
function ModeToggle({ onAct, scheme }: { onAct: () => void; scheme: 'light' | 'dark' }) {
  const surfaces = SURFACES[scheme];
  const accent = ANDROID_ACCENT[scheme];
  return (
    <View style={styles.toggleRow} pointerEvents="box-none">
      <View style={[styles.toggle, { borderColor: surfaces.muted }]} accessibilityRole="radiogroup">
        <View accessibilityRole="radio" accessibilityState={{ selected: true }} style={[styles.toggleSegment, { backgroundColor: accent }]}>
          <Text style={[styles.toggleLabel, { color: '#fff' }]}>Chat</Text>
        </View>
        <Pressable accessibilityRole="radio" accessibilityState={{ selected: false }} onPress={onAct} style={styles.toggleSegment}>
          <Text style={[styles.toggleLabel, { color: surfaces.foreground }]}>Fast</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  toggleRow: { width: '100%', alignItems: 'center' },
  toggle: { flexDirection: 'row', borderWidth: 1, borderRadius: 18, overflow: 'hidden' },
  toggleSegment: { paddingHorizontal: 22, paddingVertical: 7 },
  toggleLabel: { fontSize: 14, fontWeight: '500' },
  dock: { position: 'absolute', left: 0, right: 0, bottom: 0, gap: 16 },
  // Three lines plus their spacing, with room for the newest to run to two. Fixed so the dock
  // doesn't jump as lines accumulate.
  status: { width: '100%', height: 88, justifyContent: 'flex-end', paddingHorizontal: 28, gap: 2 },
  captionLine: { fontSize: 16, textAlign: 'center' },
  nudge: { fontSize: 14, textAlign: 'center' },
  nudgeButton: { paddingVertical: 6, borderRadius: 12 },
  controls: {
    width: '100%',
    height: 52,
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 20,
    gap: 12,
  },
  caption: { flex: 1, fontSize: 15, textAlign: 'center' },
  roundButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  progressTrack: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    height: 4,
    overflow: 'hidden',
  },
  progressBar: { height: 4 },
});
