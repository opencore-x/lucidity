import * as React from 'react';
import { Modal, View, Pressable, StyleSheet, Alert } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, HStack, Image, Button, Spacer } from '@expo/ui/swift-ui';
import { frame, padding, glassEffect, shapes, contentShape, onTapGesture } from '@/lib/ui/modifiers';
import { RecordingWaveform, VOICE_BOX } from '../LucidComposer';
import { BottomGlow, type GlowState } from './BottomGlow';
import { VoiceScrim } from './VoiceScrim';
import { ACCENT, MUTED } from '../lucidChat';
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
const SCRIM_HEIGHT = 300;
/** Gap under the controls row. The scrim hides the tab bar, so the dock only has to clear the
 *  home indicator rather than the bar. */
const DOCK_GAP = 12;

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
   */
  const dismiss = React.useCallback(() => {
    void stopAloud();
    speak.stop();
    if (sending) stop('');
    voice.closeSession();
    closeVoice();
  }, [speak, sending, stop, voice, closeVoice]);

  const state: GlowState = voice.recording
    ? 'listening'
    : sending || voice.stopping
      ? 'thinking'
      : speak.speaking
        ? 'speaking'
        : 'idle';

  return (
    <Modal transparent visible={open} animationType="fade" onRequestClose={dismiss}>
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
        <Host style={styles.wave} colorScheme={scheme}>
          <RecordingWaveform
            color={voice.recording ? ACCENT : MUTED}
            active={voice.recording}
            onPress={voice.toggle}
          />
        </Host>
        <Host style={styles.controls} colorScheme={scheme}>
          <HStack spacing={14}>
            <Spacer />
            <RoundButton systemName="text.alignleft" onPress={openSheet} />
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
  wave: { width: '100%', height: VOICE_BOX, paddingHorizontal: 20 },
  controls: { width: '100%', height: 52 },
});
