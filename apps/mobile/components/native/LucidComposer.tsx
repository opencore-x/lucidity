import { FileAttachment } from './FileAttachment';
import { useVideoAttachment } from '@/hooks/useVideoAttachment';
import { queuesFor } from '@/hooks/useOutbox';
import { preuploadImages, withPreparedImages } from '@/lib/imagePreupload';
import { playVideo } from '@/lib/playVideo';
import { noteKeystroke, perf } from '@/lib/perfMeter';
import { useAgentCommands } from '@/hooks/useAgentCommands';
import { useAgentModels } from '@/hooks/useAgentModels';
import { agentModelLabel, composerModelPreferences } from '@/lib/agentModels';
import { CommandHints } from './CommandHints';
import { ComposerPanel } from './ComposerPanel';
import {
  agentCommandHints,
  agentCommandCompletion,
  commandDraftProblem,
} from '@/lib/agentCommands';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import { useRouter } from 'expo-router';
import { ComposerCard } from './ComposerCard';
import { composerKeyboard } from '../../modules/composer-keyboard';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import { shellDraftCommand } from '@/lib/shellCommands';
import type { ShellCommandsView } from '@/hooks/useShellCommands';
import * as React from 'react';
import { AppState, useWindowDimensions } from 'react-native';
import {
  HStack,
  VStack,
  ZStack,
  Button,
  Image,
  Menu,
  TextField,
  Text,
  Spacer,
  useNativeState,
  type TextFieldRef,
} from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  buttonStyle,
  textFieldStyle,
  background,
  shapes,
  scaleEffect,
  animation,
  Animation,
  onAppear,
  onTapGesture,
  contentShape,
  opacity,
  clipShape,
  resizable,
  aspectRatio,
  font,
  foregroundStyle,
  accessibilityLabel,
  accessibilityElement,
  accessibilityIdentifier,
  fixedSize,
  disabled as disabledModifier,
  layoutPriority,
  lineLimit,
  autocorrectionDisabled,
  textInputAutocapitalization,
} from '@/lib/ui/modifiers';
import { effortLabel } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import {
  useDaemonConfigStore,
  type ModelRole,
} from '@/stores/daemonConfigStore';
import { PROVIDER_NAMES, otherProvider } from '@/lib/providerHandoff';
import { useEnvStore } from '@/stores/envStore';
import { useWorkspaceModelSettings } from '@/hooks/useWorkspaceModelSettings';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import {
  type ComposerImage,
  MAX_IMAGES,
  takePhoto,
  hasClipboardImage,
  watchClipboardImage,
  pasteImageFromClipboard,
} from '@/lib/imageAttachments';

const ICON_BLUE = '#0A84FF';
const MUTED_GRAY = '#8E8E93';

/** Min height for the field's single-line state (and the recording waveform), so an empty composer
 *  reads as one comfortable text row before the controls sit beneath it. */
const CONTROL_BOX = 30;

/** Side length of an attached-image thumbnail chip shown above the field. */
const THUMB = 56;

/** Apple's minimum comfortable target. The mic draws at 28pt, so on its own it's well under this —
 *  `micHitSlop()` below grows the hit rect to HIT_BOX without moving anything on screen. */
const HIT_BOX = 44;

/** SwiftUI has no `hitSlop`, so this is the equivalent: size the frame up to HIT_BOX, make that
 *  whole frame hit-testable, then pull the *layout* footprint back to CONTROL_BOX with negative
 *  padding. The symbol still draws at its own size and the row geometry is unchanged — only the
 *  touch target grows, into the composer's existing padding (so it stays inside the glass card,
 *  where SwiftUI will still hit-test it). */
const micHitSlop = () => [
  frame({ width: HIT_BOX, height: HIT_BOX }),
  contentShape(shapes.rectangle()),
  padding({ all: -(HIT_BOX - CONTROL_BOX) / 2 }),
];

// Decorative recording waveform: a full-width row of capsule bars that pulse in a wave travelling
// right→left. It's purely cosmetic — not driven by mic amplitude (the STT engines expose no level).
// Each bar scales on Y between WAVE_MIN and WAVE_MAX forever (autoreversing), and a per-bar start
// `delay` staggers the phase so the crest slides across. Delay grows leftward (rightmost bar leads)
// → the wave reads as flowing right→left. All tunables — bump WAVE_BARS for density.
const WAVE_BARS = 24;
const WAVE_BAR_W = 4; // capsule width — a touch wider now the bars are tall, or they read spindly
// Base (crest) height; scaleEffect only ever shrinks from here, so a bar can't outgrow its box.
// Sized against VOICE_BOX rather than the old one-line CONTROL_BOX: a voice session has no button
// row under it any more, so the waveform inherits that space (#316).
const WAVE_BAR_H = 58;
/** Height of the waveform's box in a session. Roughly the old field + control row + their spacing,
 *  so the composer card stays the size it was and the bars simply fill what the buttons vacated. */
export const VOICE_BOX = 68;
const WAVE_MIN = 0.28; // trough scale
const WAVE_MAX = 1; // crest scale
const WAVE_HALF_CYCLE = 0.6; // seconds for one trough→crest sweep (a full cycle is twice this)
const WAVE_PHASE_STEP = 0.06; // per-bar delay → how tight the travelling wave is

/** The bars shown in place of the field for the whole voice session. Tapping anywhere on them
 *  toggles listening — a full-width target, far easier to hit than the 28pt mic.
 *
 *  `active` is what separates the two states the session has: listening (bars travelling, full
 *  strength) and idle between turns (bars settled and dimmed, waiting for a tap). Without that
 *  distinction a persistent waveform would claim to be listening the entire time. */
export function RecordingWaveform({
  color,
  active,
  onPress,
}: {
  color: string;
  active: boolean;
  onPress: () => void;
}) {
  // A modifier value that's already at its target on first render never animates. Start the bars
  // low and flip to their animated state from SwiftUI's `onAppear`, which fires only AFTER the view
  // is on screen with the low state committed — so the false→true change is a real transition that
  // kicks off the (indefinitely repeating) scale. A JS `requestAnimationFrame` flip raced that first
  // native commit and sometimes landed before it, so SwiftUI saw no change and the bars snapped to
  // full height and sat there (the intermittent "stuck tall").
  const [appeared, setAppeared] = React.useState(false);
  const running = appeared && active;
  return (
    <HStack
      spacing={0}
      alignment="center"
      modifiers={[
        frame({ maxWidth: Infinity, minHeight: VOICE_BOX }),
        opacity(active ? 1 : 0.4),
        // Without contentShape only the bars themselves take a tap — the gaps between them (most of
        // the row) would fall through. This makes the whole strip one target.
        contentShape(shapes.rectangle()),
        onTapGesture(onPress),
        onAppear(() => setAppeared(true)),
      ]}>
      {Array.from({ length: WAVE_BARS }, (_, i) => (
        <React.Fragment key={i}>
          <HStack
            spacing={0}
            modifiers={[
              frame({ width: WAVE_BAR_W, height: WAVE_BAR_H }),
              background(color, shapes.capsule()),
              scaleEffect({ x: 1, y: running ? WAVE_MAX : WAVE_MIN }),
              animation(
                Animation.easeInOut({ duration: WAVE_HALF_CYCLE })
                  .delay((WAVE_BARS - 1 - i) * WAVE_PHASE_STEP)
                  .repeat({ repeatCount: 1_000_000, autoreverses: true }),
                running
              ),
            ]}>
            {/* empty: the capsule background + fixed frame *is* the bar; the child just satisfies
                HStack's required `children`. */}
            <Spacer />
          </HStack>
          {i < WAVE_BARS - 1 ? <Spacer /> : null}
        </React.Fragment>
      ))}
    </HStack>
  );
}

/**
 * A persistent floating glass composer for the Ask Lucid chat — the same SwiftUI
 * pattern as {@link import('./TaskComposer.js').TaskComposer} (glass HStack, multiline
 * TextField, ▲ submit) so SwiftUI's keyboard avoidance floats it above the keyboard,
 * but WITHOUT the task composer's ✕ / close-on-blur (a chat input stays put).
 *
 * Rendered as the bottom-aligned child of a `Host` ZStack. Clears itself after a
 * send by resetting the observable text state (keeps focus, so the keyboard stays
 * up for the next message). While a reply is streaming, Stop sits beside Send so
 * the user can cancel the current turn or queue a follow-up.
 *
 * Exposes `dismissKeyboard()` via ref — the SwiftUI TextField owns the keyboard, so RN's
 * `Keyboard.dismiss()` can't resign it; callers (e.g. opening the fan wheel) blur it here.
 */
export type LucidComposerHandle = {
  dismissKeyboard: () => void;
  setText: (text: string, opts?: { focus?: boolean }) => void;
  focus: (opts?: { atEnd?: boolean }) => void;
};

/** Voice-mode wiring for the composer (#290): a mic button + the live interim transcript.
 *  Only supplied on the Ask Lucid pod; absent → the composer is text-only as before. */
export type ComposerVoice = {
  /** Voice mode is on → the trailing control shows the mic while the field is empty. */
  active: boolean;
  /** The voice session is open → the waveform stands in for the field until it's closed, across
   *  as many turns as you like. */
  open: boolean;
  /** Currently listening → the bars travel. Idle-in-session → they settle and dim. */
  recording: boolean;
  /** Stopped, transcript still landing (~1s of native teardown). The waveform gives way to
   *  "Transcribing…" so the tap reads as acknowledged instead of ignored. */
  stopping: boolean;
  /** Mic tapped → enter the session and start listening. */
  onOpen: () => void;
  /** Waveform tapped → stop and send if listening, start listening again if idle. */
  onToggle: () => void;
  /** Leave the session, discarding anything in flight. The chat surface owns the dismissal control. */
  onClose: () => void;
  /** Voice engine name, announced with the mic's accessibility label. */
  tierLabel?: string;
};

export const LucidComposer = React.forwardRef<
  LucidComposerHandle,
  {
    feature?: 'ask' | 'code';
    provider?: 'claude' | 'codex';
    supportsImages?: boolean;
    draftKey?: string;
    commandSessionId?: string;
    commandContext?: import('@lucidity/shared').AgentCommandContext;
    placeholder: string;
    onSubmit: (text: string, images?: ComposerImage[], later?: string) => void | false | Promise<void | false>;
    validateReply?: (text: string) => void;
    shell?: Pick<ShellCommandsView, 'run' | 'label' | 'useHere'>;
    /** A live turn can accept text immediately instead of queueing a follow-up. */
    onSteer?: (text: string) => Promise<void>;
    /** Present while a turn can be stopped; independent of whether sending is disabled. */
    onStop?: () => void;
    disabled?: boolean;
    voice?: ComposerVoice;
    voiceDismissButton?: boolean;
    /** Fires on every text change — typed, prefilled via `setText`, or cleared on send — so a
     *  caller can keep a per-session draft. */
    onChangeText?: (text: string) => void;
    /** Which model/effort pair the pill edits: `code` on the Code tab, `chat` everywhere else
     *  (Ask Lucid). Defaults to `chat`. */
    role?: ModelRole;
    /** Offered when this conversation's provider can't take the turn (allowance, sign-in) and
     *  the other one can: move the conversation there. */
    onContinueWith?: (provider: 'claude' | 'codex') => void;
  }
>(function LucidComposer(
  {
    placeholder,
    onSubmit,
    validateReply,
    shell,
    onSteer,
    onStop,
    disabled = false,
    voice,
    voiceDismissButton,
    onChangeText,
    role = 'chat',
    feature = role === 'chat' ? 'ask' : 'code',
    provider,
    supportsImages = true,
    commandSessionId,
    commandContext,
    draftKey = role === 'chat' ? 'chat' : 'code',
    onContinueWith,
  },
  ref
) {
  const router = useRouter();
  const availability = useComputerAvailability(feature, provider);
  const computer = useComputerStore((s) => s.presence?.computer);
  const draftsHydrated = useComputerDraftStore((s) => s.hydrated);
  const draftAccount = useComputerDraftStore((s) => s.account);
  const draftRestored = useComputerDraftStore((s) => s.drafts[draftKey]?.restoredAt);
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  // Confirmed settings and the provider catalog are shared with the model picker.
  const daemonConfig = useDaemonConfigStore((s) => s.config);
  const inheritedPreferences = composerModelPreferences(daemonConfig, role, provider, commandSessionId);
  const modelContext = role === 'code' ? commandContext : undefined;
  const workspaceModels = useWorkspaceModelSettings(modelContext, inheritedPreferences.provider);
  const modelPreferences = composerModelPreferences(daemonConfig, role, provider, commandSessionId, workspaceModels.preferences);
  const commandProvider = modelPreferences.provider ?? 'claude';
  const modelCatalog = useAgentModels(commandProvider, !!modelPreferences.provider, modelContext, commandSessionId);
  const modelLabel = modelContext && !workspaceModels.ready
    ? (workspaceModels.error || !workspaceModels.availability.canSend ? 'Model settings unavailable' : 'Loading model…')
    : agentModelLabel(
    modelPreferences.provider,
    modelCatalog.models,
    modelPreferences.model,
    !daemonConfig || modelCatalog.loading
  );
  const selectedEffort = (modelContext && !workspaceModels.ready) || modelPreferences.effort === 'auto' ? null : modelPreferences.effort;
  const alternative = otherProvider(commandProvider);
  const alternativeReady = useComputerAvailability(feature, alternative).canSend;
  const canHandOff = useComputerAvailability('provider-handoff').canSend;
  const offerSwitch =
    !!onContinueWith && availability.state === 'provider' && alternativeReady && canHandOff;
  const commandCatalog = useAgentCommands(
    commandProvider,
    !!commandSessionId || !!commandContext,
    commandContext
  );
  const openModelSheet = useModelSheetStore((s) => s.open);
  const voiceHintSeen = useEnvStore((s) => s.voiceHintSeen);
  const setVoiceHintSeen = useEnvStore((s) => s.setVoiceHintSeen);
  const textState = useNativeState('');
  const valueRef = React.useRef('');
  const [value, setValue] = React.useState('');
  const shellMode = !!shell && shellDraftCommand(value) !== undefined;
  const fieldRef = React.useRef<TextFieldRef>(null);
  const keyboardFocusFrame = React.useRef<number | null>(null);
  const keepKeyboardFocus = React.useCallback(() => {
    if (keyboardFocusFrame.current !== null) cancelAnimationFrame(keyboardFocusFrame.current);
    keyboardFocusFrame.current = requestAnimationFrame(() => {
      keyboardFocusFrame.current = null;
      // Use Expo's focus API so its SwiftUI FocusState agrees with UIKit after Return.
      void fieldRef.current?.focus();
    });
  }, []);
  React.useEffect(() => () => {
    if (keyboardFocusFrame.current !== null) cancelAnimationFrame(keyboardFocusFrame.current);
  }, []);
  const commandCaret = React.useRef<number | null>(null);
  React.useLayoutEffect(() => {
    if (commandCaret.current === null) return;
    const caret = commandCaret.current;
    commandCaret.current = null;
    void fieldRef.current?.setSelection(caret, caret);
  }, [value]);
  const canStop = !!onStop;
  const recording = voice?.recording ?? false;
  const stopping = voice?.stopping ?? false;
  // The session owns the composer while it's open: the waveform stands in for the field and the
  // attach/model controls step aside. This is a mode, not a per-utterance
  // flash — it survives sending a turn and hearing the reply.
  const inVoice = !!voice?.active && !!voice.open;
  // Drives the trailing control: an empty voice-mode composer shows the mic, any text shows send.
  // Tracked in React (not just `valueRef`) so the button swaps as you type. While recording we show
  // a waveform in place of the field, so the interim transcript is no longer mirrored in — the hook
  // captures it and auto-submits the final on stop.
  const [hasText, setHasText] = React.useState(false);
  // Attached photos (vision inputs), downscaled on pick. Cleared on send alongside the text.
  const [images, setImages] = React.useState<ComposerImage[]>([]);
  const hasContent = hasText || images.length > 0;
  const takeover = React.useRef<AbortController | null>(null);
  React.useEffect(() => () => {
    takeover.current?.abort();
    takeover.current = null;
  }, [draftKey, draftAccount, computer?.id, provider, feature, value, images, disabled]);
  // Held in a ref so the imperative handle's stable closures always call the latest callback.
  const onChangeTextRef = React.useRef(onChangeText);
  onChangeTextRef.current = (text) => {
    noteKeystroke();
    const store = useComputerDraftStore.getState();
    perf.time('draft.put', () => store.put(draftKey, { ...store.drafts[draftKey], text, images }));
    onChangeText?.(text);
  };
  useNativeTextChange(textState, (text) => {
    if (text !== valueRef.current) {
      getSharedRoomClient()?.activity('input');
      setNotice(null);
    }
    valueRef.current = text;
    setValue(text);
    setHasText(text.trim().length > 0);
    onChangeTextRef.current?.(text);
  });
  React.useEffect(() => {
    if (!draftsHydrated) return;
    const draft = useComputerDraftStore.getState().drafts[draftKey];
    const text = draft?.text ?? '';
    valueRef.current = text;
    setValue(text);
    textState.set(text);
    setHasText(text.trim().length > 0);
    setImages(draft?.images ?? []);
  }, [draftKey, draftsHydrated, draftAccount, draftRestored, textState]);
  /** Why Send did nothing, shown by the composer instead of a popup. */
  const [notice, setNotice] = React.useState<{ text: string; connection?: boolean } | null>(null);

  const addImages = (picked: ComposerImage[]) => {
    if (!picked.length) return;
    setNotice(null);
    getSharedRoomClient()?.activity('input');
    const next = [...images, ...picked].slice(0, MAX_IMAGES);
    setImages(next);
    const store = useComputerDraftStore.getState();
    store.put(draftKey, { ...store.drafts[draftKey], text: valueRef.current, images: next });
  };
  const removeImage = (uri: string) => {
    setNotice(null);
    const next = images.filter((i) => i.uri !== uri);
    setImages(next);
    const store = useComputerDraftStore.getState();
    store.put(draftKey, { ...store.drafts[draftKey], text: valueRef.current, images: next });
  };

  const videoWork = useVideoAttachment(draftKey, addImages, images);
  React.useEffect(() => {
    void preuploadImages(images).catch(() => {});
  }, [feature, images]);

  // Remaining free slots (per-turn cap). Drives the menu's picker limit and greys the trigger.
  const remaining = MAX_IMAGES - images.length;

  // Shrink the preview chips so a full row (up to MAX_IMAGES) fits the field instead of overflowing
  // it — a fixed THUMB times 6 runs past the column. Cap at THUMB for a few photos; below that split
  // the available width (16pt field padding each side, 8pt gaps). Never below 40pt to keep the ✕ tappable.
  const { width: windowWidth, fontScale } = useWindowDimensions();
  // Keep the editor's line budget usable at Dynamic Type sizes without asking the
  // keyboard-safe stack to squeeze its glyphs into a shorter layout frame.
  const codeDraftLines = Math.max(2, Math.floor((images.length ? 4 : 6) / Math.max(1, fontScale)));
  const thumbSize = images.length
    ? Math.max(
        40,
        Math.min(THUMB, Math.floor((windowWidth - 32 - (images.length - 1) * 8) / images.length))
      )
    : THUMB;
  const attachDisabled = disabled || videoWork.busy || !supportsImages || remaining <= 0;

  // Whether the attach menu offers Paste — the native `Menu` is declarative, so the clipboard
  // state has to live in React (not be probed in a tap handler like the old action sheet did).
  // Refreshed on mount, on any foregrounded clipboard change, and on app-foreground (iOS hides
  // change events for copies made in other apps, so returning to the app re-checks).
  const [canPaste, setCanPaste] = React.useState(false);
  React.useEffect(() => {
    let alive = true;
    const refresh = () => void hasClipboardImage().then((v) => alive && setCanPaste(v));
    refresh();
    const unwatch = watchClipboardImage(refresh);
    const appSub = AppState.addEventListener('change', (s) => s === 'active' && refresh());
    return () => {
      alive = false;
      unwatch();
      appSub.remove();
    };
  }, []);

  React.useImperativeHandle(
    ref,
    () => ({
      dismissKeyboard: () => {
        // Save the native field before a worktree switch unmounts this composer.
        const text = textState.get();
        valueRef.current = text;
        onChangeTextRef.current?.(text);
        void fieldRef.current?.blur();
      },
      // Focus without touching the text — used when the collapsed compose button reveals
      // the composer, so the keyboard opens on an intact draft.
      focus: async (opts?: { atEnd?: boolean }) => {
        await fieldRef.current?.focus();
        if (opts?.atEnd)
          await fieldRef.current?.setSelection(valueRef.current.length, valueRef.current.length);
      },
      // Set the field's text: from a suggestion pill (`focus` defaults on, so the keyboard opens
      // ready to edit or send — we never auto-submit), or when restoring a session's saved draft
      // on switch (`focus: false`, leaving the keyboard state untouched).
      setText: (t: string, opts?: { focus?: boolean }) => {
        valueRef.current = t;
        setValue(t);
        textState.set(t);
        setHasText(t.trim().length > 0);
        onChangeTextRef.current?.(t);
        if (opts?.focus !== false) void fieldRef.current?.focus();
      },
    }),
    [textState]
  );

  const chooseCommand = (name: string) => {
    const next = agentCommandCompletion(name, commandCatalog.commands);
    commandCaret.current = next.length;
    valueRef.current = next;
    setValue(next);
    textState.set(next);
    setHasText(true);
    onChangeTextRef.current?.(next);
    void fieldRef.current?.focus();
  };
  const hints =
    !inVoice ? agentCommandHints(value, commandCatalog.commands) : null;
  const hintsMessage = !commandSessionId && !commandContext
    ? 'Start a conversation to use commands.'
    : (commandCatalog.error ??
      (commandCatalog.loading
        ? 'Loading commands…'
        : hints?.length
          ? undefined
          : 'No matching commands.'));

  const steering = React.useRef(false);
  const [runningShell, setRunningShell] = React.useState(false);
  const shellSubmission = React.useRef(false);
  const liveDraft = React.useRef<{ draftKey: string; images: ComposerImage[]; disabled: boolean } | null>(null);
  React.useLayoutEffect(() => {
    liveDraft.current = { draftKey, images, disabled };
    return () => { liveDraft.current = null; };
  }, [draftKey, images, disabled]);
  const clearDraft = () => {
    valueRef.current = '';
    setValue('');
    textState.set('');
    setHasText(false);
    setImages([]);
    onChangeTextRef.current?.('');
    useComputerDraftStore.getState().put(draftKey, { text: '' });
  };
  const savingSend = React.useRef(false);
  const submit = async (intent: 'send' | 'steer' = 'send') => {
    if (savingSend.current || steering.current || takeover.current || disabled) return;
    setNotice(null);
    const v = valueRef.current.trim();
    try { validateReply?.(v); }
    catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Review the message reference before sending.' });
      return;
    }
    const command = shell && shellDraftCommand(v);
    if (command !== undefined && shell) {
      if (shellSubmission.current) return;
      const problem = !command ? 'Type a shell command after !.'
        : images.length ? 'Remove attachments before running a shell command.'
        : command.length > 10000 ? 'Shell commands must fit in 10,000 characters.' : undefined;
      if (problem) { setNotice({ text: problem }); return; }
      shellSubmission.current = true;
      setRunningShell(true);
      try {
        await shell.run(command, () => {
          const live = liveDraft.current;
          if (!live || live.draftKey !== draftKey || live.images.length || live.disabled || valueRef.current.trim() !== v) return false;
          try { validateReply?.(v); } catch { return false; }
          clearDraft();
          return true;
        });
      } catch (error) {
        if (liveDraft.current?.draftKey === draftKey)
          setNotice({ text: error instanceof Error ? error.message : 'Could not run the command. Your draft is kept.' });
      } finally {
        shellSubmission.current = false;
        setRunningShell(false);
      }
      return;
    }
    const problem = commandDraftProblem(v, {
      enabled: true,
      sessionId: commandSessionId,
      busy: canStop,
      images: images.length,
      ...commandCatalog,
    });
    if (problem) {
      setNotice({ text: problem });
      return;
    }
    // Send on text OR attachments — an image with no caption is a valid "look at this".
    if ((!v && images.length === 0) || disabled) return;
    if (images.some(image => !image.file) && !supportsImages) {
      setNotice({ text: 'Images are not supported here yet. Remove them, or keep this draft for a compatible chat.' });
      return;
    }
    const client = getSharedRoomClient();
    let current = client?.availability(feature, provider) ?? availability;
    if (client && (current.state === 'other_device' || client.snapshot().yielded)) {
      const controller = new AbortController();
      takeover.current = controller;
      try {
        await client.useHereForSend(controller.signal);
        if (controller.signal.aborted || getSharedRoomClient() !== client || valueRef.current.trim() !== v) return;
        current = client.availability(feature, provider);
      } catch (error) {
        if (!controller.signal.aborted)
          setNotice({ text: error instanceof Error ? error.message : 'Your draft is kept. Try Send again.' });
        return;
      } finally {
        if (takeover.current === controller) takeover.current = null;
      }
    }
    // Connection trouble queues the message instead of holding it in the composer.
    const offline = !current.canSend && !!computer && queuesFor(current);
    if (!current.canSend && !offline) {
      setNotice({ text: `${current.title}. ${current.detail}`, connection: true });
      return;
    }
    if (videoWork.busy) return;
    if (!offline && images.some(image => image.file && !image.upload) && !client?.availability('file-attachments').canSend) {
      setNotice({ text: 'Connect to an updated computer to send documents. Your draft is kept.' });
      return;
    }
    // An offline computer has no turn to steer, so the message queues like any other.
    if (intent === 'steer' && onSteer && !offline) {
      if (images.length) {
        setNotice({ text: 'Steering supports text. Use Send to queue attachments with your message.' });
        return;
      }
      steering.current = true;
      try {
        await onSteer(v);
      } catch (error) {
        setNotice({ text: error instanceof Error ? error.message : 'Your draft is kept. Try again.' });
        return;
      } finally {
        steering.current = false;
      }
    } else {
      let later: string | undefined;
      if (images.length && !offline) {
        const upload = await videoWork.upload(images);
        if (upload.state === 'stopped') return;
        if (upload.state === 'blocked') {
          setNotice({ text: `${upload.note} Your draft is kept.` });
          return;
        }
        if (upload.state === 'later') later = upload.note;
      }
      if (liveDraft.current?.draftKey !== draftKey || liveDraft.current.images !== images || useComputerDraftStore.getState().account !== draftAccount || valueRef.current.trim() !== v) return;
      try {
        savingSend.current = true;
        if (await onSubmit(v, images.length ? withPreparedImages(images) : undefined, later) === false) return;
      } catch (error) {
        setNotice({ text: error instanceof Error ? error.message : 'Review the message reference before sending.' });
        return;
      } finally { savingSend.current = false; }
    }
    if (liveDraft.current?.draftKey !== draftKey || liveDraft.current.images !== images || useComputerDraftStore.getState().account !== draftAccount || valueRef.current.trim() !== v) return;
    clearDraft();
  };

  // The mic that opens a session: offered while the field is empty.
  // Never while one is open — the session's own row owns the composer then.
  const showMic = !!voice?.active && !hasContent && !inVoice;
  const stopButton = canStop ? (
    <Button
      onPress={onStop}
      modifiers={[buttonStyle('plain'), accessibilityLabel('Stop response')]}>
      <Image systemName="stop.circle.fill" size={28} modifiers={[...micHitSlop(), foregroundStyle('primary')]} />
    </Button>
  ) : null;

  return (
    <VStack
      spacing={8}
      modifiers={[frame({ maxWidth: Infinity }), padding({ leading: 8, trailing: 8, bottom: 6 })]}>
      {hints !== null ? (
        <ComposerPanel testID="composer-command-panel">
          <CommandHints
            commands={hints}
            message={hintsMessage}
            onSelect={chooseCommand}
            onRetry={(commandSessionId || commandContext) && commandCatalog.error ? commandCatalog.refresh : undefined}
          />
        </ComposerPanel>
      ) : null}
      {offerSwitch && !shellMode ? (
        <ComposerPanel testID="composer-provider-notice">
          <Text modifiers={[font({ size: 14 })]}>
            {`${availability.title}. ${PROVIDER_NAMES[alternative]} can carry on with this conversation; it gets the messages above.`}
          </Text>
          <Button
            label={`Continue with ${PROVIDER_NAMES[alternative]}`}
            onPress={() => onContinueWith(alternative)}
          />
        </ComposerPanel>
      ) : null}
      {shellMode && shell ? (
        <ComposerPanel testID="composer-shell-mode">
          <Text modifiers={[font({ size: 14 })]}>{`Shell command · runs in ${shell.label}`}</Text>
          {shell.useHere ? <Button label="Use on this device" onPress={shell.useHere} /> : null}
        </ComposerPanel>
      ) : null}
      {notice ? (
        <ComposerPanel testID="composer-notice">
          <Text modifiers={[font({ size: 14 })]}>{notice.text}</Text>
          {notice.connection ? (
            <Button label="Connection details" onPress={() => router.push('/connect-computer')} />
          ) : null}
        </ComposerPanel>
      ) : null}
      <ComposerCard
        modifiers={[
          accessibilityElement('contain'),
          accessibilityIdentifier('composer-input'),
          // Give typing and sending their full height before allocating space to hints.
          layoutPriority(1),
          // In a session the card is a deliberate dead zone: cancelling is a tap OUTSIDE the composer,
          // and losing a capture because you caught the padding a few points wide of the bars would be
          // a rotten trade. Swallowing taps here gives the waveform a generous forgiving margin — the
          // mitigation task #316 asks for against accidental cancels. Only while a session is open, so
          // nothing changes for the text composer.
          ...(inVoice ? [contentShape(shapes.rectangle()), onTapGesture(() => {})] : []),
        ]}>
        {videoWork.status ? <HStack spacing={8}>
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED_GRAY)]}>{videoWork.status}</Text>
          <Spacer /><Button label="Cancel" onPress={videoWork.cancel} />
        </HStack> : null}
        {images.length > 0 ? (
          // Attached-photo strip above the field: each thumbnail carries a corner ✕ to drop it.
          <HStack spacing={8} modifiers={[
            frame({ maxWidth: Infinity, alignment: 'leading' }),
            accessibilityElement('contain'),
            accessibilityIdentifier('composer-attachments'),
          ]}>
            {images.map((img) => (
              <ZStack key={img.uri} alignment="topTrailing">
                <VStack spacing={3}>
                {img.file ? <FileAttachment attachment={img} size={thumbSize} /> : <Image
                  uiImage={img.uri}
                  modifiers={[
                    resizable(),
                    aspectRatio({ contentMode: 'fill' }),
                    frame({ width: thumbSize, height: thumbSize }),
                    clipShape('roundedRectangle', 10),
                    onTapGesture(() => { if (img.video && !videoWork.busy) playVideo(img.video.uri); }),
                  ]}
                />}
                {img.video ? <>
                  <Button
                    label={`Play · ${Math.ceil(img.video.duration)}s`}
                    onPress={() => playVideo(img.video!.uri)}
                    modifiers={[disabledModifier(videoWork.busy), accessibilityLabel('Play attached video')]}
                  />
                  <Text modifiers={[font({ size: 12 }), foregroundStyle(MUTED_GRAY)]}>
                    {(img.video.size / 1048576).toFixed(1)} MB
                  </Text>
                </> : null}
                </VStack>
                <Button onPress={() => { if (!videoWork.busy) removeImage(img.uri); }} modifiers={[buttonStyle('plain'), accessibilityLabel(`Remove ${img.file?.name ?? (img.video ? 'video' : 'photo')}`)]}>
                  <Image systemName="xmark.circle.fill" size={20} color="#FFFFFFEE" />
                </Button>
              </ZStack>
            ))}
          </HStack>
        ) : null}
        {/* ChatGPT-style stacking: the field owns the full width and grows upward with the draft, and
          the controls live on their own row beneath it — so a wrapped message never runs behind the
          + or send buttons the way it did in the old single-row, three-column layout. */}
        {inVoice && stopping ? (
          // The tap landed and the capture is over; the engine is still unwinding its native
          // transcribe job. Standing in for the field keeps the composer from resizing twice, and
          // says plainly that the text is coming.
          <HStack
            spacing={0}
            alignment="center"
            modifiers={[frame({ maxWidth: Infinity, minHeight: VOICE_BOX, alignment: 'leading' })]}>
            <Text modifiers={[font({ size: 16 }), foregroundStyle(MUTED_GRAY)]}>Transcribing…</Text>
            <Spacer />
          </HStack>
        ) : inVoice && voice ? (
          // The session's standing UI, and now the ONLY control in it. Travelling bars while
          // listening, settled and dimmed between turns — tap either way. It stays put through
          // send/reply/speak: you talk, hear the answer, and talk again without reopening anything.
          <VStack spacing={6} modifiers={[frame({ maxWidth: Infinity })]}>
            <RecordingWaveform
              color={ICON_BLUE}
              active={recording}
              onPress={() => {
                setVoiceHintSeen(true); // learned by doing — the hint has done its job
                voice.onToggle();
              }}
            />
            {/* The first session explains the waveform gesture until the first stop. */}
            {!voiceHintSeen ? (
              <Text
                modifiers={[
                  font({ size: 12 }),
                  foregroundStyle(MUTED_GRAY),
                  frame({ maxWidth: Infinity, alignment: 'center' }),
                ]}>
                {voiceDismissButton ? 'Tap waveform to stop' : 'Tap to stop · tap outside to cancel'}
              </Text>
            ) : null}
          </VStack>
        ) : (
          <TextField
            ref={fieldRef}
            text={textState}
            placeholder={placeholder}
            axis="vertical"
            modifiers={[
              textFieldStyle('plain'),
              disabledModifier(disabled),
              // Reserve two lines; larger text uses fewer visible lines before scrolling.
              role === 'code' ? lineLimit({ min: 2, max: codeDraftLines }) : lineLimit(),
              frame({ maxWidth: Infinity, minHeight: CONTROL_BOX }),
              // Size the outer frame too; an inner fixedSize can still overflow a compressed frame.
              ...(role === 'code' ? [fixedSize({ horizontal: false, vertical: true })] : []),
              padding({ all: 4 }),
              ...(shellMode ? [autocorrectionDisabled(), textInputAutocapitalization('never'), accessibilityLabel('Shell command')] : []),
              // Handle hardware Return natively so Shift+Return cannot also submit the draft.
              composerKeyboard(() => submit(), () => submit('steer'), keepKeyboardFocus, !!shell),
            ]}
          />
        )}
        {/* A voice session keeps its waveform controls; an active response can still be stopped. */}
        {inVoice ? (
          canStop ? (
            <HStack>
              <Spacer />
              {stopButton}
            </HStack>
          ) : null
        ) : (
          <HStack spacing={8} alignment="center" modifiers={[
            frame({ maxWidth: Infinity }),
            accessibilityElement('contain'),
            accessibilityIdentifier('composer-controls'),
          ]}>
            {attachDisabled ? (
              // Cap reached (or a reply streaming): an inert, greyed + keeps the row's shape.
              <Image systemName="plus.circle.fill" size={28} color={MUTED_GRAY} />
            ) : (
              // Tap the + for a dropdown of image sources — a native menu anchored to the button
              // (ChatGPT-style), not a bottom action sheet. Each item downscales to JPEG before it
              // lands in state. Paste only appears when the clipboard holds an image.
              <Menu
                label={
                  <Image
                    systemName="plus.circle.fill"
                    size={28}
                    color={ICON_BLUE}
                    modifiers={micHitSlop()}
                  />
                }
                modifiers={[buttonStyle('plain'), accessibilityLabel('Attachments')]}>
                <Button label="Gallery" systemImage="photo.on.rectangle"
                  onPress={() => void videoWork.pick('gallery', feature === 'code')} />
                <Button label="Files" systemImage="folder"
                  onPress={() => void videoWork.pick('files', feature === 'code')} />
                <Button
                  label="Take Photo"
                  systemImage="camera"
                  onPress={() => void takePhoto().then(addImages)}
                />
                {canPaste ? (
                  <Button
                    label="Paste"
                    systemImage="doc.on.clipboard"
                    onPress={() => void pasteImageFromClipboard().then(addImages)}
                  />
                ) : null}
              </Menu>
            )}
            {/* Cached model names stay visible offline. Automatic effort is kept in the picker. */}
            <Button
              onPress={() => {
                openModelSheet(role, modelContext ? { context: modelContext, provider: commandProvider, resume: commandSessionId } : undefined);
              }}
              modifiers={[
                buttonStyle('plain'),
                lineLimit(1),
                accessibilityLabel(
                  `Model and effort, ${modelLabel}${selectedEffort ? `, ${effortLabel(selectedEffort)}` : ''}`
                ),
                accessibilityIdentifier('composer-model'),
              ]}>
              <HStack
                spacing={5}
                modifiers={[
                  padding({ horizontal: 12, vertical: 6 }),
                  background(scheme === 'dark' ? '#FFFFFF1A' : '#0000000D', shapes.capsule()),
                  contentShape(shapes.capsule()),
                ]}>
                <Text
                  modifiers={
                    daemonConfig
                      ? [font({ size: 14 }), layoutPriority(-1)]
                      : [font({ size: 14 }), layoutPriority(-1), foregroundStyle(MUTED_GRAY)]
                  }>
                  {modelLabel}
                </Text>
                {selectedEffort ? (
                  <Text modifiers={[font({ size: 14 }), foregroundStyle(MUTED_GRAY), fixedSize()]}>
                    {effortLabel(selectedEffort)}
                  </Text>
                ) : null}
              </HStack>
            </Button>
            <Spacer />
            <HStack spacing={16}>
              {stopButton}
              {showMic && voice ? (
                // Opens the voice session and starts listening in one tap. Everything after that
                // happens on the waveform, so this button has no other states.
                <Button
                  onPress={voice.onOpen}
                  modifiers={[
                    buttonStyle('plain'),
                    disabledModifier(disabled),
                    accessibilityLabel(
                      voice.tierLabel ? `Talk to Lucid · ${voice.tierLabel} voice` : 'Talk to Lucid'
                    ),
                  ]}>
                  <Image
                    systemName="waveform"
                    size={28}
                    color={ICON_BLUE}
                    modifiers={micHitSlop()}
                  />
                </Button>
              ) : (
                <Button
                  onPress={() => submit()}
                  modifiers={[buttonStyle('plain'), disabledModifier(shellMode && runningShell),
                    accessibilityLabel(shellMode ? 'Run command' : 'Send message')]}>
                  <Image
                    systemName="arrow.up.circle.fill"
                    size={28}
                    color={hasContent && !disabled ? ICON_BLUE : MUTED_GRAY}
                    modifiers={micHitSlop()}
                  />
                </Button>
              )}
            </HStack>
          </HStack>
        )}
      </ComposerCard>
    </VStack>
  );
});
