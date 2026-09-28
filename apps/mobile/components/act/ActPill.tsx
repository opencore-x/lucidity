import * as React from 'react';
import {
  Alert,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, { FadeInDown, FadeOutDown, LinearTransition } from 'react-native-reanimated';
import { Check, CircleAlert, MessageCircle, Square, Trash2, X, Zap } from 'lucide-react-native';
import { FullWindowOverlay } from 'react-native-screens';
import { isDismissal, type CommandStep, type Task } from '@lucidity/shared';
import GlassMaterial from '@/components/tabbar/GlassMaterial';
import { ThinkingOrb, type OrbState } from '@/components/native/thinking-orb';
import { useToastPlacement } from '@/components/toastPlacement';
import { choicesOf, useActCommands, type ActStatus } from '@/hooks/useActCommands';
import { useActVoiceTrigger } from '@/hooks/useActVoiceTrigger';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { COLORS } from '@/lib/theme';
import { toSpeakable } from '@/lib/voice/speakable';
import { speakAloud, stopAloud } from '@/lib/voice/tts/speaker';
import { useActStore } from '@/stores/actStore';
import { useEnvStore } from '@/stores/envStore';
import { useSheetStore } from '@/stores/sheetStore';
import { useTranscriptSheetStore } from '@/stores/transcriptSheetStore';
import { useChatTurn } from './useChatTurn';
import { shouldAutoHandoff } from '@/lib/fastHandoff';
import { useAutoHandoff } from '@/hooks/useAutoHandoff';

/**
 * How long the pill stays up after the last thing that happened. The mic stays open all that time,
 * so the next instruction needs no tap; "done" or "that's all" closes it sooner.
 */
const HIDE_AFTER_MS = 120_000;
const PILL_HEIGHT = 44;
const MESSAGE_RADIUS = 18;
/** How long "Opening Team." stays in the pill before it listens again. */
const NAVIGATION_NOTE_MS = 1000;

/**
 * How Act's reply is tinted: green for something made or changed, red for a delete, orange when it
 * couldn't do it. The same green and red the app uses elsewhere (milestone rows, the accessory).
 */
type Tone = 'changed' | 'removed' | 'problem' | 'plain';
const TONE_COLORS: Record<Exclude<Tone, 'plain'>, string> = { changed: '#22C55E', removed: '#FF3B30', problem: '#FF9500' };
function toneOf(status: ActStatus, step: CommandStep | undefined): Tone {
  if (status === 'error' || step?.kind === 'unclear') return 'problem';
  switch (step?.kind) {
    case 'delete':
    case 'delete_project':
      return 'removed';
    case 'create_task':
    case 'create_project':
    case 'complete':
    case 'reopen':
    case 'start':
    case 'reschedule':
    case 'move':
    case 'comment':
    case 'add_subtasks':
    case 'rename':
    case 'describe':
    case 'set_status':
    case 'priority':
    case 'repeat':
    case 'remind':
    case 'set_milestone':
    case 'archive_project':
    case 'rename_project':
      return 'changed';
    default:
      return 'plain';
  }
}
const TONE_ICONS = { changed: Check, removed: Trash2, problem: CircleAlert } as const;

/** The end of a long line, which is the part that just changed. */
const tail = (text: string, max = 44) => (text.length > max ? `…${text.slice(-max)}` : text);

/**
 * The Act pill: what the Lucid button opens when it's set to Act.
 *
 * The voice overlay covers the bottom third of the screen, which is fine for a conversation and
 * wrong for "go to projects and open the first task": the whole point is watching the app move.
 * So Act is a capsule the size of a toast, sitting where the toast sits, with the thinking orb
 * for its state and one line for what it heard or did. Nothing else on screen is covered or
 * blocked; the container passes every touch through except the pill's own.
 *
 * Plain React Native rather than SwiftUI, like the tab bar it sits on, so one file serves both
 * platforms and the orb (Skia) needs no bridge.
 */
export function ActPill() {
  const active = useActStore((s) => s.active);
  const presses = useActStore((s) => s.presses);
  const press = useActStore((s) => s.press);
  const close = useActStore((s) => s.close);
  const voiceMode = useEnvStore((s) => s.voiceMode);
  const kokoroEnabled = useEnvStore((s) => Platform.OS === 'android' || s.kokoroEnabled);
  const setVoiceTarget = useEnvStore((s) => s.setVoiceTarget);
  const trial = useEnvStore((s) => s.autoHandoffTrial);
  const target = useActStore((s) => s.target);
  const setTarget = useActStore((s) => s.setTarget);
  // Fast mode acts on what is said; Chat mode asks Lucid and reads the answer. Same pill.
  const savedTarget = useEnvStore((s) => s.voiceTarget);
  const chatMode = (trial ? target : savedTarget) === 'ask';
  const openTaskSheet = useSheetStore((s) => s.openSheet);
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme === 'dark' ? 'dark' : 'light'];
  const { bottom, leading } = useToastPlacement();
  const { width, height } = useWindowDimensions();
  const [heard, setHeard] = React.useState('');
  // The type-instead prompt is up: the pill waits for it rather than timing out underneath it.
  const [typing, setTyping] = React.useState(false);

  // The pill stays up over the task it opened, so the next thing can be "complete it".
  const openTask = React.useCallback((task: Task) => openTaskSheet(task), [openTaskSheet]);
  const act = useActCommands({ onOpenTask: openTask });
  const { run, reset, choose, undo, warm } = act;
  const chat = useChatTurn();
  const { halt, forget, stopSpeaking } = chat;
  React.useEffect(() => {
    if (active) warm();
  }, [active, warm]);
  const voice = useVoiceInput({
    enabled: voiceMode,
    // Hands-free, and instructions are short: a second and a half of quiet ends one, on every
    // engine. Parakeet's own four seconds made "open projects" feel slow unless you tapped, and
    // one second cut people off when they paused mid-sentence.
    endAfterPauseMs: 1500,
    onFinal: (text) => {
      if (isDismissal(text)) {
        void stopAloud();
        halt();
        close();
        return;
      }
      setHeard(text);
      const env = useEnvStore.getState();
      if ((env.autoHandoffTrial ? useActStore.getState().target : env.voiceTarget) === 'act') run(text);
      else chat.send(text);
    },
    // Talking over the spoken reply cuts it off. The result itself stays up (and its Undo with it)
    // until the next instruction replaces it.
    onRecordingStart: () => {
      void stopAloud();
      stopSpeaking();
    },
  });
  const { open: sessionOpen, openSession, closeSession, toggle, cancel } = voice;
  const auto = shouldAutoHandoff(trial, active, chatMode ? 'ask' : 'act', act.state.step?.kind) && act.state.status === 'done' && !!act.state.handoff;
  useAutoHandoff(auto, act.state.handoff, (handoff) => {
    cancel();
    void stopAloud();
    setTarget('ask');
    chat.send(handoff.remaining.join('\n'), { handoff, automatic: true });
    reset();
  });
  // Direct Chat access can interrupt a pending Jev classification too.
  const enteredChat = React.useEffectEvent(() => reset());
  React.useEffect(() => {
    if (chatMode) enteredChat();
  }, [chatMode]);

  useActVoiceTrigger({ active, presses, sessionOpen, openSession, toggle,
    resumeAfterSilence: sessionOpen && !typing && !voice.opening && !voice.recording &&
      !voice.stopping && !voice.error && act.state.status === 'idle' && !chat.asked,
  });

  // Runs when the pill closes, not whenever these functions change: halt() is new on every render,
  // and as a dependency it re-ran this while closed, whose reset() re-rendered, in a loop.
  const onClosed = React.useEffectEvent(() => {
    closeSession();
    // A result from last time must not be read out and listened after when the pill next opens.
    reset();
    // Closing is "I'm done": stop reading out, and stop a reply still being written.
    halt();
    forget();
  });
  React.useEffect(() => {
    if (!active) onClosed();
  }, [active]);

  const { status, step, reply, canUndo } = act.state;
  const finished = status === 'done' || status === 'error';
  // Going somewhere confirms itself: the screen changes, and there is nothing to undo. So no
  // message above the pill and nothing said out loud: the pill itself reads "Opening Team." for
  // a second, then goes back to listening.
  const quiet = status === 'done' && (step?.kind === 'navigate' || step?.kind === 'open' || step?.kind === 'back') && !canUndo;
  // Hands-free: say the reply, then listen for the next instruction, so "What should the task
  // say?" can simply be answered. Listening only after the voice has finished keeps the mic from
  // hearing the app talk.
  React.useEffect(() => {
    if (!active || chatMode || auto || !finished || typing) return;
    let cancelled = false;
    void (async () => {
      if (quiet) await new Promise((r) => setTimeout(r, NAVIGATION_NOTE_MS));
      else if (reply && kokoroEnabled) await speakAloud(reply);
      if (!cancelled && useActStore.getState().active) openSession();
    })();
    return () => {
      cancelled = true;
    };
  }, [active, chatMode, auto, finished, reply, kokoroEnabled, quiet, typing, openSession]);

  // Chat is hands-free too: once Lucid has answered and finished reading it out, listen again. The
  // short wait covers the moment between the reply landing and its voice starting.
  React.useEffect(() => {
    if (!active || !chatMode || typing || !chat.asked || !chat.finished || chat.speaking) return;
    const timer = setTimeout(() => {
      if (useActStore.getState().active) openSession();
    }, 700);
    return () => clearTimeout(timer);
  }, [active, chatMode, typing, chat.asked, chat.finished, chat.speaking, chat.replyId, openSession]);

  const choices = chatMode ? [] : choicesOf(step);
  const offerLucid = !chatMode && !auto && finished && (status === 'error' || step?.kind === 'lucid' || step?.kind === 'unclear');
  const busy = voice.opening || voice.recording || voice.stopping || status === 'thinking' || (chatMode && chat.sending);

  // Counted from the last thing that happened. An open mic hearing nothing isn't something
  // happening, or with the mic always open the pill would never go.
  const hearing =
    voice.stopping || status === 'thinking' || (voice.recording && !!voice.partial) || chat.sending || chat.speaking;
  React.useEffect(() => {
    if (!active || hearing || typing) return;
    const timer = setTimeout(close, HIDE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [active, hearing, typing, status, reply, close]);

  if (!active) return null;

  const orb: OrbState = voice.recording ? 'listening' : 'working';
  // What the pill shows when the mic isn't the news: what's being worked on, the navigation note,
  // or what you last said.
  const settled =
    status === 'thinking'
      ? act.state.heard
        ? tail(act.state.heard)
        : 'Working…'
      : finished && quiet && reply
        ? reply
        : (finished || chatMode) && heard
          ? tail(heard)
          : null;
  const label =
    voice.error && !busy
      ? voice.error
      : voice.recording
        ? voice.partial
          ? tail(voice.partial)
          : 'Listening…'
        : voice.opening
          ? 'Getting ready…'
          : voice.stopping
            ? 'Transcribing…'
            : (settled ?? (typing ? 'Type your instruction…' : 'Getting ready…'));
  // The pill is yours: listening, what it heard, working. What Act says back sits above it.
  const tone = toneOf(status, step);
  const ToneIcon = tone === 'plain' ? null : TONE_ICONS[tone];

  /** Somewhere you can't talk out loud: long-press the pill and type the instruction instead. */
  const typeInstead = () => {
    cancel();
    setTyping(true);
    Alert.prompt(chatMode ? 'Chat' : 'Quick actions', chatMode ? 'What do you want to ask Lucid?' : 'What should Lucid do?', [
      { text: 'Cancel', style: 'cancel', onPress: () => setTyping(false) },
      {
        text: 'Go',
        onPress: (text?: string) => {
          setTyping(false);
          const instruction = text?.trim();
          if (!instruction) return;
          setHeard(instruction);
          if (chatMode) chat.send(instruction);
          else run(instruction);
        },
      },
    ]);
  };
  /**
   * A manual transfer uses the same context as an automatic one. The trial keeps this choice
   * only for the open interaction; legacy mode still remembers it.
   */
  const switchToChat = (carry: string | null = offerLucid && heard ? heard : null) => {
    setTarget('ask');
    if (!trial) setVoiceTarget('ask');
    const handoff = act.state.handoff;
    cancel();
    reset();
    if (carry) {
      const accepted = chat.send(handoff ? handoff.remaining.join('\n') : carry, { handoff });
      if (accepted && !handoff) act.handedToChat();
    }
    else if (!voice.recording) openSession();
  };
  const askLucid = () => switchToChat(heard || null);
  const switchToFast = () => {
    halt();
    forget();
    reset();
    setTarget('act');
    if (!trial) setVoiceTarget('act');
    if (!voice.recording) openSession();
  };
  /** The full conversation, when the reply is longer than a glance. */
  const openConversation = () => useTranscriptSheetStore.getState().show();
  const chatNotice = !chatMode
    ? null
    : !chat.availability.canSend
      ? `${chat.availability.title}. ${chat.availability.detail}`
      : chat.blocked
        ? 'Your request is saved. Retry when you’re ready.'
      : !chat.asked
        ? chat.movedFrom
        : null;

  return (
    <AboveSheets>
      <Animated.View
        pointerEvents="box-none"
        entering={FadeInDown.duration(220)}
        exiting={FadeOutDown.duration(180)}
        style={[styles.container, { bottom: bottom + 8, left: 16 + leading, right: 16 }]}>
        {chatMode && chat.notice ? (
          <Text accessibilityLiveRegion="polite" style={[styles.action, { color: colors.foreground }]}>{chat.notice}</Text>
        ) : null}
        {chatMode && (chatNotice || chat.asked) ? (
          <Animated.View layout={LinearTransition}>
            <Glass radius={MESSAGE_RADIUS} style={{ maxWidth: width - 32 - leading }}>
              {chatNotice || chat.failed ? (
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { borderRadius: MESSAGE_RADIUS, backgroundColor: `${TONE_COLORS.problem}33` }]}
                />
              ) : null}
              <Pressable accessibilityRole="button" accessibilityHint="Opens the whole conversation" onPress={openConversation}>
                <ScrollView style={{ maxHeight: height * 0.4, flexGrow: 0 }} contentContainerStyle={styles.message}>
                  <Text style={[styles.messageText, { color: colors.foreground }]}>
                    {chatNotice ?? (chat.reply ? toSpeakable(chat.reply) : 'Thinking…')}
                  </Text>
                </ScrollView>
              </Pressable>
            </Glass>
          </Animated.View>
        ) : !chatMode && finished && reply && !quiet ? (
          <Animated.View key={reply} entering={FadeInDown.duration(180)} layout={LinearTransition}>
            <Glass radius={MESSAGE_RADIUS} style={{ maxWidth: width - 32 - leading }}>
              {tone !== 'plain' ? (
                <View
                  pointerEvents="none"
                  style={[StyleSheet.absoluteFill, { borderRadius: MESSAGE_RADIUS, backgroundColor: `${TONE_COLORS[tone]}33` }]}
                />
              ) : null}
              <View style={styles.message}>
                {ToneIcon && tone !== 'plain' ? <ToneIcon size={16} color={TONE_COLORS[tone]} strokeWidth={2.5} /> : null}
                <Text numberOfLines={3} style={[styles.messageText, { color: colors.foreground }]}>
                  {reply}
                </Text>
                {canUndo ? (
                  <Pressable accessibilityRole="button" onPress={undo} hitSlop={8}>
                    <Text style={[styles.action, { color: colors.foreground }]}>Undo</Text>
                  </Pressable>
                ) : null}
              </View>
            </Glass>
          </Animated.View>
        ) : null}
        {choices.length > 0 || offerLucid || (chatMode && (chat.failed || chat.blocked)) ? (
          <Animated.View layout={LinearTransition} style={styles.choices} pointerEvents="box-none">
            {choices.map((c, i) => (
              <Chip key={`${i}-${c.label}`} label={c.label} color={colors.foreground} onPress={() => choose(c.step)} />
            ))}
            {chatMode && chat.failed ? (
            <Chip label={chat.switchLabel} color={colors.foreground} onPress={chat.switchProvider} />
          ) : null}
          {chatMode && chat.blocked && chat.availability.canSend ? (
            <Chip label="Retry" color={colors.foreground} onPress={chat.retry} />
          ) : null}
          {offerLucid && heard ? (
              <Chip label="Chat with Lucid instead" color={colors.foreground} onPress={askLucid} />
            ) : null}
          </Animated.View>
        ) : null}
        <Animated.View layout={LinearTransition} style={styles.row}>
          <Glass radius={PILL_HEIGHT / 2} style={{ maxWidth: width - 32 - leading - PILL_HEIGHT - 8, flexShrink: 1 }}>
            <View style={styles.pill}>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={voice.recording ? 'Send' : 'Speak'}
                accessibilityHint={Platform.OS === 'ios' ? 'Long-press to type instead' : undefined}
                onPress={press}
                onLongPress={Platform.OS === 'ios' ? typeInstead : undefined}
                style={styles.body}>
                <ThinkingOrb state={orb} size={20} paused={!busy} />
                <Text numberOfLines={2} style={[styles.label, { color: colors.foreground }]}>
                  {label}
                </Text>
              </Pressable>
              <Pressable accessibilityRole="button" accessibilityLabel="Close" onPress={close} hitSlop={10}>
                <X size={16} color={colors.mutedForeground} strokeWidth={2.5} />
              </Pressable>
            </View>
          </Glass>
          {/* Beside the pill rather than in it: switching mode isn't part of what the pill is doing. */}
          {(!trial || chatMode) ? <Glass radius={PILL_HEIGHT / 2}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={chatMode && chat.sending ? 'Stop reply' : chatMode ? 'Switch to Quick actions' : 'Chat with Lucid instead'}
              onPress={chatMode && chat.sending ? halt : chatMode ? switchToFast : () => switchToChat()}
              hitSlop={6}
              style={styles.round}>
              {chatMode && chat.sending ? (
                <Square size={18} color={colors.foreground} fill={colors.foreground} />
              ) : chatMode ? (
                <Zap size={20} color={colors.foreground} strokeWidth={2} />
              ) : (
                <MessageCircle size={20} color={colors.foreground} strokeWidth={2} />
              )}
            </Pressable>
          </Glass> : null}
        </Animated.View>
      </Animated.View>
    </AboveSheets>
  );
}

/**
 * The task sheet is a native SwiftUI sheet, which UIKit presents over everything React Native
 * draws, pill included. On iOS the pill lives in a window of its own above sheets; touches outside
 * its own views pass through. Android's sheets are Compose dialogs and keep the old behaviour.
 */
function AboveSheets({ children }: { children: React.ReactNode }) {
  return Platform.OS === 'ios' ? <FullWindowOverlay>{children}</FullWindowOverlay> : <>{children}</>;
}

/**
 * The tab bar's glass behind content that sizes itself. `GlassMaterial` lays its children out
 * absolutely and takes its size from the caller, which suits the bar's fixed geometry and
 * collapses a content-sized pill to nothing, so here it is only the background.
 */
function Glass({ radius, style, children }: { radius: number; style?: StyleProp<ViewStyle>; children: React.ReactNode }) {
  return (
    <View style={[{ borderRadius: radius }, style]}>
      <GlassMaterial borderRadius={radius} style={StyleSheet.absoluteFill}>
        {null}
      </GlassMaterial>
      {children}
    </View>
  );
}

function Chip({ label, color, onPress }: { label: string; color: string; onPress: () => void }) {
  return (
    <Glass radius={18}>
      <Pressable accessibilityRole="button" onPress={onPress} style={styles.chip}>
        <Text numberOfLines={1} style={[styles.chipLabel, { color }]}>
          {label}
        </Text>
      </Pressable>
    </Glass>
  );
}

const styles = StyleSheet.create({
  container: { position: 'absolute', alignItems: 'center', gap: 8 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8, maxWidth: '100%' },
  round: { width: PILL_HEIGHT, height: PILL_HEIGHT, alignItems: 'center', justifyContent: 'center' },
  message: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingHorizontal: 14, paddingVertical: 10 },
  messageText: { flexShrink: 1, fontSize: 15 },
  choices: { alignItems: 'center', gap: 6, maxWidth: '100%' },
  pill: {
    minHeight: PILL_HEIGHT,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 12,
    paddingRight: 14,
    gap: 12,
  },
  body: { flexShrink: 1, flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
  label: { flexShrink: 1, fontSize: 15 },
  action: { fontSize: 15, fontWeight: '600' },
  chip: { paddingHorizontal: 16, paddingVertical: 9 },
  chipLabel: { fontSize: 15, fontWeight: '500', maxWidth: 300 },
});
