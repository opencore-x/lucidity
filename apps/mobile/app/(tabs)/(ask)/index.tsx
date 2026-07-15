import * as React from 'react';
import { View, Alert } from 'react-native';
import { Stack, useFocusEffect } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Host, Button, Image, Menu } from '@expo/ui/swift-ui';
import { buttonStyle, frame } from '@/lib/ui/modifiers';
import { ChatGlow } from '@/components/native/ChatGlow';
import { useEnvStore } from '@/stores/envStore';
import {
  ConnectionToast,
  connStateOf,
  useStableConnState,
} from '@/components/native/ConnectionToast';
import { DiagDot, RoomDiagnostics } from '@/components/native/RoomDiagnostics';
import {
  ChatSurface,
  HeaderTitle,
  shareConversation,
  fabGlass,
  ACCENT,
  FAB_ICON_SIZE,
  type Suggestion,
} from '@/components/native/lucidChat';
import { HeaderBlurFade } from '@/components/native/HeaderBlurFade';
import { HoldToTalkBar } from '@/components/native/HoldToTalkBar';
import { type LucidComposerHandle } from '@/components/native/LucidComposer';
import { useColorScheme, useThemeColors } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { layout } from '@/lib/layout';
import { useLucid, EMPTY_MESSAGES } from '@/hooks/useLucidAsk';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useSpeakReply } from '@/hooks/useSpeakReply';
import { stopAloud } from '@/lib/voice/tts/speaker';

// Empty-chat hints — a taste of what Lucid can do. Tapping one prefills the composer
// (doesn't send). NOTE: some of these lean on tools Lucid isn't fully wired to yet
// (mail, calendar) — tracked in GH #98; this is the design surface, copy gets trued up there.
const LUCID_SUGGESTIONS: Suggestion[] = [
  {
    icon: 'checklist',
    label: 'Break down a task',
    prompt: 'Break "Plan for the analytics feature" into real subtasks.',
  },
  {
    icon: 'calendar.badge.clock',
    label: 'Reschedule stale tasks',
    prompt: 'Find my overdue and stale tasks and reschedule them for sensible days.',
  },
  {
    icon: 'envelope',
    label: 'Draft a Gmail reply',
    prompt: 'Draft a reply to my latest important email.',
  },
  { icon: 'calendar', label: "Today's calendar", prompt: "What's on my calendar today?" },
  {
    icon: 'globe',
    label: 'Research a topic',
    prompt: 'Do some web research on a topic and summarize the key points for me.',
  },
  {
    icon: 'clock.arrow.circlepath',
    label: 'Daily briefing agent',
    prompt: 'Set up a recurring agent that sends me a short briefing every morning.',
  },
  { icon: 'brain', label: 'Remember for later', prompt: 'Remember this for next time: ' },
];

/** A bare header button (iOS 26 glasses header items automatically). Requests a briefing. */
function HeaderBriefingButton({
  onPress,
  scheme,
}: {
  onPress: () => void;
  scheme: 'dark' | 'light';
}) {
  return (
    <Host matchContents colorScheme={scheme}>
      <Button
        onPress={onPress}
        modifiers={[buttonStyle('plain'), frame({ width: 32, height: 32 })]}>
        <Image systemName="list.bullet.rectangle" size={18} color={ACCENT} />
      </Button>
    </Host>
  );
}

/**
 * The floating glass FAB for the Lucid chat — mirrors the Code tab's control. Host-less
 * (renders inside ChatSurface's Host so it rides the keyboard). One action for now: Clear.
 * (No "Close" — the Lucid pod is a single permanent chat with no session/tab to close.)
 */
function LucidMenu({ onShare, onClear }: { onShare: () => void; onClear: () => void }) {
  return (
    <Menu
      label={
        <Image
          systemName="square.stack"
          size={FAB_ICON_SIZE}
          color={ACCENT}
          modifiers={fabGlass()}
        />
      }>
      <Button label="Share conversation" systemImage="square.and.arrow.up" onPress={onShare} />
      <Button label="Clear chat" systemImage="eraser" role="destructive" onPress={onClear} />
    </Menu>
  );
}

export default function LucidChatScreen() {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = colorScheme === 'dark';
  const colors = useThemeColors();
  const insets = useSafeAreaInsets();
  const headerHeight = insets.top + 44; // standard (non-large) iOS nav bar
  const glowStyle = useEnvStore((s) => s.glowStyle);
  const glowIdle = useEnvStore((s) => s.glowIdle);

  const {
    sessions,
    status,
    closeCode,
    daemonConnected,
    machine,
    ask,
    resend,
    briefing,
    reconnect,
    stop,
    clearSession,
    setViewing,
    getSnapshot,
    getDiagLog,
  } = useLucid();
  const messages = sessions[''] ?? EMPTY_MESSAGES;
  const sending = messages.some((m) => m.role === 'lucid' && m.state === 'streaming');
  // Debounced so a brief socket flap (e.g. the daemon restarting) doesn't flash the toast.
  const connState = useStableConnState(connStateOf(status, daemonConnected, closeCode));
  const [diagOpen, setDiagOpen] = React.useState(false);
  const composerRef = React.useRef<LucidComposerHandle>(null);
  // Voice mode: tapping the composer mic dismisses the keyboard and reveals the press-and-hold
  // bar (the SwiftUI mic can't do a hold gesture — see HoldToTalkBar). The bar owns start/stop.
  const [holdMode, setHoldMode] = React.useState(false);

  // Voice (#290/#291): one mic in the composer, no mode toggle. Talk → the reply is spoken;
  // type → silent. `speakNextRef` is flipped right before a spoken send and consumed by
  // useSpeakReply when the matching reply appears. `speak.stop` is handed to the mic so starting
  // to talk again silences Lucid mid-sentence (barge-in). `voiceMode` is just the master
  // "show the mic" switch (Settings; on by default).
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const speakNextRef = React.useRef(false);
  const speak = useSpeakReply({ messages, shouldSpeakRef: speakNextRef });
  const voiceInput = useVoiceInput({
    enabled: voiceMode,
    onFinal: (t) => {
      speakNextRef.current = true; // this turn was spoken → speak its reply
      ask(t, { spoken: true });
    },
    onRecordingStart: () => {
      speak.stop(); // barge-in: silence an auto-spoken reply…
      void stopAloud(); // …and a manual long-press "Speak" too
    },
  });
  React.useEffect(() => {
    if (voiceInput.error) Alert.alert('Voice', voiceInput.error);
  }, [voiceInput.error]);
  // Voice mode turned off in Settings while the hold bar is up → close it and drop any capture.
  React.useEffect(() => {
    if (!voiceMode && holdMode) {
      voiceInput.cancel();
      setHoldMode(false);
    }
  }, [voiceMode, holdMode, voiceInput]);

  // While this pod is focused the user is viewing the general chat — clears its
  // attention dot and marks new '' replies as seen. Reset to null on blur.
  useFocusEffect(
    React.useCallback(() => {
      setViewing('');
      return () => setViewing(null);
    }, [setViewing])
  );

  return (
    <View style={[layout.flex1, { backgroundColor: COLORS[scheme].background }]}>
      <Stack.Screen
        options={{
          title: 'Lucid',
          // Two-line title: the daemon host we're talking to rides under "Lucid". `machine` sticks
          // once learned, so it survives a reconnect rather than blinking out.
          headerTitle: () => <HeaderTitle title="Lucid" subtitle={machine} scheme={scheme} />,
          // Transparent bar; the fade under it is done by <HeaderBlurFade> (a progressive-blur
          // overlay), NOT headerBlurEffect. The native iOS 26 scroll-edge effect can't be used —
          // it targets a native RN ScrollView, but our transcript is a SwiftUI ScrollView in a
          // Host — and a plain headerBlurEffect is a hard-edged frosted bar, which read as wrong.
          headerTransparent: true,
          headerShadowVisible: false,
          headerStyle: { backgroundColor: 'transparent' },
          // Status dot on the LEFT (tap → room diagnostics); a briefing button on the RIGHT.
          headerLeft: () => <DiagDot onPress={() => setDiagOpen(true)} getSnapshot={getSnapshot} />,
          headerRight: () => <HeaderBriefingButton onPress={() => briefing('')} scheme={scheme} />,
        }}
      />
      {/* Ambient glow behind the chat — the user picks the style (or Off) in
          Settings → Chat Glow. Absolute-fill, first painted child so every sibling
          (transcript, toast) layers above it. */}
      <ChatGlow style={glowStyle} thinking={sending} idleEnabled={glowIdle} scheme={scheme} />
      {/* No outer paddingTop: the surface fills to the top so its scroll extends UNDER the
          transparent blur header; `topInset` clears the first row (see ChatSurface). */}
      <View style={{ flex: 1 }}>
        <ChatSurface
          messages={messages}
          emptyHint="Lucid can help with your day — tap one, or just ask:"
          placeholder="Chat with Lucid"
          onSubmit={(t, images) => ask(t, { images })}
          onStop={() => stop('')}
          onResend={(id) => resend('', id)}
          sending={sending}
          reconnecting={status !== 'open'}
          composerRef={composerRef}
          scheme={scheme}
          dark={dark}
          suggestions={LUCID_SUGGESTIONS}
          fab={
            <LucidMenu
              onShare={() => void shareConversation(messages)}
              onClear={() => clearSession('')}
            />
          }
          topInset={headerHeight}
          voice={
            voiceMode
              ? {
                  active: true,
                  recording: voiceInput.recording,
                  // Tap the mic → dismiss the keyboard and reveal the press-and-hold bar.
                  onMic: () => {
                    composerRef.current?.dismissKeyboard();
                    setHoldMode(true);
                  },
                }
              : undefined
          }
        />
      </View>
      {/* Progressive-blur fade over the top edge — the transcript blurs and tapers under the
          transparent nav bar (stand-in for the iOS 26 scroll-edge effect our SwiftUI scroll
          can't use). Absolute + non-interactive, so it never shifts layout or eats taps. */}
      <HeaderBlurFade barHeight={headerHeight} />
      {/* Connection status as a floating Liquid Glass toast — absolutely positioned just
          above the composer (rides up with the keyboard), so it never shifts the layout. */}
      <ConnectionToast
        state={connState}
        machine={machine}
        topInset={headerHeight}
        onReconnect={reconnect}
        colorScheme={scheme}
      />
      {/* Press-and-hold-to-talk bar — an RN sibling of the SwiftUI chat surface (it can't live
          inside the Host), shown only in voice mode with the keyboard dismissed. */}
      <HoldToTalkBar
        visible={holdMode}
        recording={voiceInput.recording}
        onPressIn={voiceInput.start}
        onPressOut={voiceInput.stop}
        onClose={() => {
          voiceInput.cancel();
          setHoldMode(false);
        }}
        scheme={scheme}
        bottomInset={insets.bottom}
      />
      <RoomDiagnostics
        visible={diagOpen}
        onClose={() => setDiagOpen(false)}
        getSnapshot={getSnapshot}
        getDiagLog={getDiagLog}
        scheme={scheme}
        colors={colors}
      />
    </View>
  );
}
