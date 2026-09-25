import { stoppableTurn } from '@/lib/chat-transcript';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import { claudeModelLabel } from '@lucidity/shared';
import { Text as RNText, Modal, View, Pressable, StyleSheet, Alert } from 'react-native';
import { useComputerAvailability } from '@/stores/computerStore';
import { useRouter } from 'expo-router';
import * as React from 'react';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, HStack, VStack, Image, Button, Picker, Spacer, Text } from '@expo/ui/swift-ui';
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
  pickerStyle,
  tag,
} from '@/lib/ui/modifiers';
import { RecordingWaveform, VOICE_BOX } from '../LucidComposer';
import { BottomGlow, type GlowState } from './BottomGlow';
import { ChatBeam } from '../ChatBeam';
import { VoiceScrim } from './VoiceScrim';
import { ACCENT, MUTED, useThinkingWord } from '../lucidChat';
import { useLucid } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { detectRequestIntent } from '@/lib/procurement/detectRequestIntent';
import { parseRequest } from '@/lib/procurement/parseRequest';
import { useRequestSheetStore } from '@/stores/requestSheetStore';
import { useOrganizations } from '@/hooks/useOrganizations';
import { useProjects } from '@/hooks/useProjects';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';
import { useEnvStore } from '@/stores/envStore';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useVoiceOverlayStore } from '@/stores/voiceOverlayStore';
import { useActStore } from '@/stores/actStore';
import { useColorScheme } from '@/hooks/useColorScheme';

const EMPTY_MESSAGES: never[] = [];
const EMPTY_LINES: never[] = [];
/** How tall the frosted band is. Deep enough to swallow the tab bar and the row of content just
 *  above it, which is what the waveform was previously drawing over. */
const SCRIM_HEIGHT = 560;
/** Gap under the controls row. The scrim hides the tab bar, so the dock only has to clear the
 *  home indicator rather than the bar. */
const DOCK_GAP = 12;
/** How many caption lines stay on screen before the oldest scrolls off. */
const CAPTION_LINES = 3;
/** Roughly how many characters fit on one caption line at size 16 in the band's width. Only used
 *  to group the live transcript; deliberately an underestimate — see {@link transcriptLines}. */
const CAPTION_CHARS_PER_LINE = 34;

/**
 * Group the live transcript into caption lines, oldest first, keeping only the last few.
 *
 * Packed by hand rather than handed to the text wrapper for two reasons. The opacity ramp in
 * {@link CaptionLines} only means something if each line is a time-ordered group of words, which
 * is exactly what packing gives us and what wrapping a single blob would not. And only the last
 * line is allowed to wrap — the ones above it are `lineLimit(1)`, so a line that overshoots gets
 * ellipsised, which would swallow words you just said. Hence the conservative width: too narrow
 * costs a little whitespace, too wide costs text.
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
 * Shared by both directions of the conversation: Lucid's sentences as they're spoken, and your
 * own words as they're transcribed. Same treatment either way — oldest at the top and dimmed,
 * newest at the bottom at full strength — because in both cases the bottom line is what is
 * happening right now and the one your eye should land on.
 */
function CaptionLines({
  lines,
  scheme,
  live = false,
}: {
  lines: string[];
  scheme: 'light' | 'dark';
  live?: boolean;
}) {
  return (
    <Host style={styles.status} colorScheme={scheme}>
      <VStack spacing={2} modifiers={[padding({ horizontal: 28 })]}>
        {lines.map((line, i) => (
          <Text
            // A spoken line is a finished sentence, so keying on its text remounts the row as the
            // stack shifts up — that's what gives it the written-in feel. A live line is rewritten
            // on every partial, several times a second, and the same key would remount it just as
            // often and flicker; index keys let SwiftUI update the text in place instead.
            key={live ? `live-${i}` : `${i}-${line.slice(0, 24)}`}
            modifiers={[
              font({ size: 16 }),
              // Older lines recede as they're pushed up, so the newest — the one being spoken or
              // heard right now — is always the one your eye lands on.
              opacity(i === lines.length - 1 ? 1 : 0.35 + i * 0.15),
              foregroundStyle({ type: 'hierarchical', style: 'primary' }),
              // The newest line is the live one, so let it wrap rather than swallowing the end in
              // an ellipsis. Older lines stay single so the stack keeps a predictable height.
              lineLimit(i === lines.length - 1 ? 2 : 1),
              truncationMode('tail'),
              multilineTextAlignment('center'),
              // Keyed on the line's position, which shifts as each new line pushes the stack up —
              // that's the change worth animating. (`animation` takes a number/bool, not the text.)
              animation(Animation.easeOut({ duration: 0.28 }), i),
            ]}>
            {line}
          </Text>
        ))}
      </VStack>
    </Host>
  );
}
/** How long a turn may sit "thinking" before we nudge about the model. A voice conversation on a
 *  fast model rarely reaches this; when it does, the user is almost certainly on a heavy coding
 *  model that doesn't belong in a spoken back-and-forth. */
const SLOW_THINKING_MS = 60_000;
/** The one model alias that's already fast enough for voice — no switch to offer. */
const FAST_VOICE_MODEL = 'haiku';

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
  const { sessions, ask, stop, providerOf } = useLucid();
  const availability = useComputerAvailability('ask', providerOf(''));
  const router = useRouter();
  const open = useVoiceOverlayStore((s) => s.voiceOpen);
  const closeVoice = useVoiceOverlayStore((s) => s.closeVoice);
  const openSheet = useVoiceOverlayStore((s) => s.openSheet);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const insets = useSafeAreaInsets();

  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = !!stoppableTurn(messages);

  const voiceMode = useEnvStore((s) => s.voiceMode);
  const setVoiceTarget = useEnvStore((s) => s.setVoiceTarget);

  // Only for someone in an organization — there is nowhere for a procurement ticket
  // to go otherwise, so the shortcut simply doesn't exist and everything stays a
  // chat turn.
  const { data: myOrgs = [] } = useOrganizations();
  const firstOrg = myOrgs[0];
  const { data: allProjects = [] } = useProjects();
  const orgProjects = React.useMemo(
    () => allProjects.filter((p) => p.organizationId === firstOrg?.id && !p.isArchived),
    [allProjects, firstOrg?.id]
  );
  const openRequest = useRequestSheetStore((s) => s.openNew);
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });

  // Same wiring the Ask screen used, moved wholesale: a spoken turn flags its reply to be spoken
  // back, and starting to talk again silences whatever Lucid is currently saying.
  /**
   * "Raise a ticket for 4 LED bulbs for K32C" opens the procurement card prefilled
   * rather than becoming a chat turn.
   *
   * Decided locally, before anything is sent, so the card appears in the second you
   * stop talking rather than after a round trip to the Mac — and so it works with
   * the daemon asleep. Lucid still never creates anything: the card is the same
   * visible, editable form the + button opens, and Send is still a deliberate tap.
   *
   * Detection is deliberately narrow. A false positive hijacks something you meant
   * to say to Lucid and puts a form in front of you, which is worse than a miss.
   */
  const handleFinal = React.useCallback(
    (t: string) => {
      const intent = firstOrg ? detectRequestIntent(t) : null;
      if (intent) {
        const parsed = parseRequest(
          intent.remainder,
          orgProjects.map((p) => ({ id: p.id, name: p.name, key: p.key }))
        );
        closeVoice();
        openRequest(firstOrg!.id, {
          title: parsed.title,
          quantity: parsed.quantity,
          forProjectId: parsed.forProjectId,
          neededBy: parsed.neededBy,
        });
        return;
      }
      speakNextRef.current = true;
      ask(t, { spoken: true });
    },
    [firstOrg, orgProjects, closeVoice, openRequest, ask]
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

  // Opening the overlay starts listening immediately — the tap that summoned Lucid is the same
  // tap that should open the mic. Waiting for a second tap on the waveform would make the FAB a
  // door rather than a microphone.
  //
  // Unless the Act pill handed over words it couldn't act on: then those are the turn, sent as if
  // spoken here, and the mic stays closed until you tap.
  const openRef = React.useRef(false);
  React.useEffect(() => {
    if (open && !openRef.current) {
      const handed = useVoiceOverlayStore.getState().takePendingAsk();
      if (handed) {
        speakNextRef.current = true;
        ask(handed, { spoken: true });
      } else voice.openSession();
    }
    openRef.current = open;
  }, [open, voice, ask]);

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
  /** Act instead: close this overlay (and its mic) completely, then open the Act pill listening. */
  const switchToAct = React.useCallback(() => {
    setVoiceTarget('act');
    dismiss();
    // The mic needs a moment to come free before the pill opens its own capture.
    setTimeout(() => useActStore.getState().press(), 300);
  }, [setVoiceTarget, dismiss]);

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
    setSpoken((prev) =>
      prev[prev.length - 1] === line ? prev : [...prev, line].slice(-CAPTION_LINES)
    );
  }, [speak.utterance]);

  // A fresh session starts from a blank caption rather than the tail of the last conversation.
  React.useEffect(() => {
    if (voice.recording) setSpoken([]);
  }, [voice.recording]);

  const speakingNow = spoken.length > 0 && (speak.speaking || !!speak.utterance);

  // Your own words, live, in the same band Lucid's replies use. Held through `stopping` as well as
  // `recording` so the text doesn't blink out the instant you stop talking — `partial` clears
  // itself once the turn commits, which is the right moment for the band to go quiet.
  const heard = voice.recording || voice.stopping ? transcriptLines(voice.partial) : EMPTY_LINES;
  // Before any audio starts there's nothing to caption, so the line reports the stage instead.
  // Crucially this covers `preparing` too: the reply has finished streaming but Kokoro is still
  // synthesising, which used to show nothing at all — several silent seconds reading as a stall.
  // The reply text is deliberately NOT shown here; racing ahead of the voice is what it looked
  // like before, and the point of the caption is that it keeps step with what you're hearing.
  const pending = voice.stopping
    ? 'Transcribing…'
    : sending || speak.preparing
      ? `${thinkingWord}…`
      : '';

  // `preparing` belongs with thinking, not idle. Without it the glow faded out in the window
  // between the reply landing and the audio starting — the one moment the user most needs to see
  // that something is still happening.
  // `opening` reads as 'thinking' rather than 'listening': the mic isn't open yet, and nothing said
  // during it is captured, so showing the listening state would invite you to start talking into a
  // dead mic. The caption below names it properly.
  const state: GlowState = voice.recording
    ? 'listening'
    : voice.opening || sending || voice.stopping || speak.preparing
      ? 'thinking'
      : speak.speaking
        ? 'speaking'
        : 'idle';

  // The single instruction line under the waveform, telling you what a tap does right now. The
  // waveform is a bare tap target with no chrome, so this is the only thing naming the gesture.
  const caption = voice.opening
    ? 'Getting ready…'
    : state === 'idle'
      ? 'Tap to speak'
      : state === 'listening'
        ? 'Listening… tap to send'
        : state === 'speaking'
          ? 'Tap to interrupt'
          : pending || 'Thinking…'; // thinking (incl. "Transcribing…")

  // Slow-turn model nudge. Opus-on-xhigh is right for coding and wrong for a spoken back-and-forth,
  // but the user can't see which model voice is on — so if a turn drags, say so. When they're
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
      onRequestClose={dismiss}
      onDismiss={onModalDismiss}>
      {/* The backdrop is a SIBLING of the content, never a wrapper. A Pressable wrapping the
          waveform would claim the touch responder and swallow its tap — the same trap documented
          on RoomDiagnostics' sheet. */}
      <Pressable style={StyleSheet.absoluteFill} onPress={dismiss} />
      {/* Frost first, then glow: a BlurView only blurs what's rendered BEHIND it, so this order
          softens the app underneath while leaving the glow and waveform crisp on top. */}
      <VoiceScrim height={SCRIM_HEIGHT} scheme={scheme} />
      {/* Both, deliberately, and in this order: `BottomGlow` is the soft diffuse band that carries
          all four states, while the beam is a hard travelling line on the very bottom edge that
          only appears while Lucid is thinking. Same pairing the Code tab uses for ChatGlow +
          ChatBeam. Skia mounts directly here because this is a plain RN Modal — inside a SwiftUI
          `Host` it would need RNHostView. */}
      <BottomGlow state={state} />
      <ChatBeam thinking={state === 'thinking'} scheme={scheme} />
      <View
        pointerEvents="box-none"
        style={[styles.dock, { paddingBottom: insets.bottom + DOCK_GAP }]}>
        {/* Explicit width, not `matchContents`: a content-sized Host collapses the waveform's
            `frame(maxWidth: Infinity)` to its intrinsic width, which left the bars bunched
            mid-screen instead of spanning the row. */}
        <ModeToggle onAct={switchToAct} scheme={scheme} />
        {!availability.canSend ? (
          <Pressable
            accessibilityRole="button"
            onPress={() => {
              closeVoice();
              router.push('/connect-computer');
            }}
            style={{ padding: 20 }}>
            <RNText selectable style={{ color: '#8E8E93', textAlign: 'center' }}>
              {availability.title}. {availability.detail}
            </RNText>
          </Pressable>
        ) : null}
        {/* The band above the waveform: Lucid's spoken lines while it talks (paced by the voice),
            your own words while you talk, the slow-turn model nudge, or nothing. Its height is
            reserved even when empty so the waveform holds still between states rather than
            hopping up and down. Speaking is checked first because the two can briefly overlap on
            barge-in, and what Lucid is saying is the thing you're about to interrupt. */}
        {speakingNow ? (
          <CaptionLines lines={spoken} scheme={scheme} />
        ) : heard.length > 0 ? (
          <CaptionLines lines={heard} scheme={scheme} live />
        ) : showSwitchNudge || showFastHint ? (
          <Host style={styles.status} colorScheme={scheme}>
            <VStack spacing={2} modifiers={[padding({ horizontal: 28 })]}>
              {showSwitchNudge ? (
                <Button onPress={switchToFastVoice}>
                  <Text
                    modifiers={[
                      font({ size: 14 }),
                      foregroundStyle(ACCENT),
                      lineLimit(2),
                      multilineTextAlignment('center'),
                    ]}>
                    {`Lucid’s on ${claudeModelLabel(chatModel!)} — review the voice model`}
                  </Text>
                </Button>
              ) : (
                <Text
                  modifiers={[
                    font({ size: 14 }),
                    foregroundStyle(MUTED),
                    lineLimit(2),
                    multilineTextAlignment('center'),
                  ]}>
                  Even fast models take a moment to think before they answer.
                </Text>
              )}
            </VStack>
          </Host>
        ) : (
          <View style={styles.status} pointerEvents="none" />
        )}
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
        {/* Bottom row: the two controls pushed to the screen's corners, with the state caption
            centered between them — where the buttons used to sit. The caption is the only thing
            naming what a waveform tap does in each state. */}
        <Host style={styles.controls} colorScheme={scheme}>
          <HStack spacing={12}>
            <RoundButton systemName="xmark" onPress={dismiss} />
            <Spacer />
            <Text
              modifiers={[
                font({ size: 15 }),
                foregroundStyle(MUTED),
                lineLimit(1),
                truncationMode('tail'),
                multilineTextAlignment('center'),
              ]}>
              {caption}
            </Text>
            <Spacer />
            <RoundButton systemName="text.alignleft" onPress={showTranscript} />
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

/**
 * Ask talks with Lucid here; Act switches the Lucid button to the small Act pill, which carries
 * out quick instructions in the app while the screen stays in view.
 */
function ModeToggle({ onAct, scheme }: { onAct: () => void; scheme: 'light' | 'dark' }) {
  return (
    <View style={styles.toggleRow} pointerEvents="box-none">
      <Host style={styles.toggle} colorScheme={scheme}>
        <Picker<string>
          selection="ask"
          onSelectionChange={(v) => {
            if (v === 'act') onAct();
          }}
          modifiers={[pickerStyle('segmented')]}>
          <Text modifiers={[tag('ask')]}>Chat</Text>
          <Text modifiers={[tag('act')]}>Fast</Text>
        </Picker>
      </Host>
    </View>
  );
}

const styles = StyleSheet.create({
  toggleRow: { width: '100%', alignItems: 'center' },
  toggle: { width: 160, height: 32 },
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
