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
import { useRouter } from 'expo-router';
import { useComputerAvailability, useComputerStore } from '@/stores/computerStore';
import { useComputerDraftStore } from '@/stores/computerDraftStore';
import { getSharedRoomClient } from '@/lib/roomClient';
import * as React from 'react';
import {
  Animated,
  AppState,
  Easing,
  Image as RNImage,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  useWindowDimensions,
} from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';

import { effortLabel } from '@lucidity/shared';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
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

const MUTED_GRAY = '#8E8E93';

/** Min height for the field's single-line state, so an empty composer reads as one comfortable
 *  text row before the controls sit beneath it. */
const CONTROL_BOX = 30;
/** A dictated paragraph would otherwise grow the card until it owned the screen. iOS has no cap
 *  because SwiftUI's `axis="vertical"` field lives inside a host that floats; this one is a docked
 *  RN view, so it scrolls internally past about six lines instead. */
const FIELD_MAX_HEIGHT = 140;

/** Side length of an attached-image thumbnail chip shown above the field. */
const THUMB = 56;

/** iOS sizes the mic's frame up to Apple's 44pt target and pulls the layout back with negative
 *  padding (`micHitSlop` in the file this replaces). React Native has `hitSlop`, which grows the
 *  target without touching the row geometry at all, so the trick is not needed here. */
const HIT_SLOP = 8;

// Decorative recording waveform: a full-width row of capsule bars that pulse in a wave travelling
// right→left. It's purely cosmetic — not driven by mic amplitude (the STT engines expose no level).
// Each bar scales on Y between WAVE_MIN and WAVE_MAX forever (autoreversing), and a per-bar start
// `delay` staggers the phase so the crest slides across. Delay grows leftward (rightmost bar leads)
// → the wave reads as flowing right→left. All tunables — bump WAVE_BARS for density.
const WAVE_BARS = 24;
const WAVE_BAR_W = 4; // capsule width — a touch wider now the bars are tall, or they read spindly
// Base (crest) height; the scale only ever shrinks from here, so a bar can't outgrow its box.
const WAVE_BAR_H = 58;
/** Height of the waveform's box in a session. Roughly the old field + control row + their spacing,
 *  so the composer card stays the size it was and the bars simply fill what the buttons vacated. */
export const VOICE_BOX = 68;
const WAVE_MIN = 0.28; // trough scale
const WAVE_MAX = 1; // crest scale
const WAVE_HALF_CYCLE = 600; // ms for one trough→crest sweep (a full cycle is twice this)
const WAVE_PHASE_STEP = 60; // per-bar delay in ms → how tight the travelling wave is

/**
 * Android twin of the bars shown in place of the field for a whole voice session. Tapping anywhere
 * on them toggles listening — a full-width target, far easier to hit than the 28pt mic.
 *
 * `active` is what separates the two states the session has: listening (bars travelling, full
 * strength) and idle between turns (bars settled and dimmed, waiting for a tap). Without that
 * distinction a persistent waveform would claim to be listening the entire time.
 *
 * The iOS file fights a SwiftUI-specific bug here — a modifier value already at its target on the
 * first render never animates, so it starts the bars low and flips them from `onAppear`. React
 * Native has the opposite shape: an `Animated.Value` is driven imperatively from an effect, which
 * by definition runs after the first commit, so there is nothing to race. The stagger is a plain
 * `Animated.delay` in front of the loop rather than inside it — inside, the delay would replay on
 * every cycle and the wave would stutter instead of travelling.
 */
export function RecordingWaveform({
  color,
  active,
  onPress,
}: {
  color: string;
  active: boolean;
  onPress: () => void;
}) {
  // Lazy state rather than a ref: the values must survive every re-render (a new one restarts the
  // animation from scratch) and a ref written during render is an eslint error here.
  const [bars] = React.useState(() =>
    Array.from({ length: WAVE_BARS }, () => new Animated.Value(WAVE_MIN))
  );

  React.useEffect(() => {
    if (!active) {
      // Settled, not stopped mid-crest: an idle session's bars have to read as one calm level.
      bars.forEach((b) => b.setValue(WAVE_MIN));
      return;
    }
    const running = bars.map((b, i) =>
      Animated.sequence([
        Animated.delay((WAVE_BARS - 1 - i) * WAVE_PHASE_STEP),
        Animated.loop(
          Animated.sequence([
            Animated.timing(b, {
              toValue: WAVE_MAX,
              duration: WAVE_HALF_CYCLE,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
            Animated.timing(b, {
              toValue: WAVE_MIN,
              duration: WAVE_HALF_CYCLE,
              easing: Easing.inOut(Easing.ease),
              useNativeDriver: true,
            }),
          ])
        ),
      ])
    );
    running.forEach((a) => a.start());
    return () => running.forEach((a) => a.stop());
  }, [active, bars]);

  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={active ? 'Stop listening' : 'Start listening'}
      style={[styles.wave, { opacity: active ? 1 : 0.4 }]}>
      {bars.map((bar, i) => (
        <Animated.View
          key={i}
          style={[styles.waveBar, { backgroundColor: color, transform: [{ scaleY: bar }] }]}
        />
      ))}
    </Pressable>
  );
}

/**
 * A persistent Material composer for the Lucid chat — the Android twin of the floating glass one.
 *
 * The behaviour is ported whole and only the material changes: a tonal `surfaceContainerHigh` card
 * with a ripple on each control, instead of an interactive `glassEffect`. Everything the iOS file
 * reasons about at length is the same here — the field owns the full width and the controls sit on
 * their own row beneath it (a wrapped message never runs behind the + or send), the mic takes the
 * send slot only while the composer is empty, a voice session replaces the field with the waveform
 * and takes the whole control row away with it, `disabled` turns send into stop.
 *
 * Three things genuinely differ.
 *
 * `useNativeState` is not imported. On iOS it hands SwiftUI a SharedObject the `TextField` observes
 * directly, so writes never re-render React; there is no such thing on Android, so this is a plain
 * controlled `TextInput` over `useState` with `valueRef` still carrying the value for the callbacks
 * that run outside render. The caret is parked with the input's own `setSelection` (the RN half of
 * the `TextFieldRef` the iOS file holds), and it has to happen in an effect rather than inside
 * `write`: the field has not seen the new text at the moment `write` runs, so a `setSelection`
 * there clamps to the OLD length and a prefilled suggestion lands around a caret parked wherever
 * it was.
 *
 * The attach menu is `@expo/ui/community/menu`, which really is cross-platform (SwiftUI `Menu` on
 * iOS, a Compose `DropdownMenu` here) but drops the leading icons: its Compose `Icon` renders null
 * for a bare SF Symbol string, the same trap `lib/icons/sfToLucide.ts` exists for. Three rows with
 * no glyphs is the Android idiom for this anyway.
 *
 * Keyboard avoidance is NOT here. `android/gradle.properties` sets `edgeToEdgeEnabled=true`, so the
 * window is not resized for the IME and anything docked at the bottom sits behind the keys — but
 * this composer is one of three things in `ChatSurface`'s floating bottom stack (queue strip, fab
 * row, composer), and lifting each of them separately would need three measurements that must agree.
 * The stack is measured and lifted as one, in `lucidChat.android.tsx`.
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
  /** Leave the session, discarding anything in flight. There's no button for this — the transcript
   *  tap outside the composer is what calls it (#316). */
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
    /** Present while a turn can be stopped; independent of whether sending is disabled. */
    onSteer?: (text: string) => Promise<void>;
    onStop?: () => void;
    disabled?: boolean;
    voice?: ComposerVoice;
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
    onStop,
    disabled = false,
    voice,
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
  const dark = scheme === 'dark';
  const accent = ANDROID_ACCENT[scheme];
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

  const [value, setValue] = React.useState('');
  const valueRef = React.useRef('');
  const fieldRef = React.useRef<TextInput>(null);
  const canStop = !!onStop;
  const recording = voice?.recording ?? false;
  const stopping = voice?.stopping ?? false;
  // The session owns the composer while it's open: the waveform stands in for the field and the
  // attach/model controls step aside entirely. This is a mode, not a per-utterance flash — it
  // survives sending a turn and hearing the reply.
  const inVoice = !!voice?.active && !!voice.open;
  // Drives the trailing control: an empty voice-mode composer shows the mic, any text shows send.
  // Tracked in React (not just `valueRef`) so the button swaps as you type.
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
  React.useEffect(() => {
    if (!draftsHydrated) return;
    const draft = useComputerDraftStore.getState().drafts[draftKey];
    const text = draft?.text ?? '';
    valueRef.current = text;
    setValue(text);
    setHasText(text.trim().length > 0);
    setImages(draft?.images ?? []);
  }, [draftKey, draftsHydrated, draftAccount, draftRestored]);
  /** Where a programmatic write wants the caret, applied by the effect below once the commit
   *  carrying that text has actually reached the field. */
  const caretRef = React.useRef<number | null>(null);
  React.useEffect(() => {
    const at = caretRef.current;
    if (at == null) return;
    caretRef.current = null;
    fieldRef.current?.setSelection(at, at);
  });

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

  // Remaining free slots (per-turn cap). Drives the picker limit and greys the trigger.
  const remaining = MAX_IMAGES - images.length;

  // Shrink the preview chips so a full row (up to MAX_IMAGES) fits the card instead of overflowing
  // it — a fixed THUMB times 6 runs past the column. Cap at THUMB for a few photos; below that split
  // the available width (16pt card padding each side, 8pt gaps). Never below 40pt to keep the ✕ tappable.
  const { width: windowWidth } = useWindowDimensions();
  const thumbSize = images.length
    ? Math.max(
        40,
        Math.min(THUMB, Math.floor((windowWidth - 32 - (images.length - 1) * 8) / images.length))
      )
    : THUMB;
  const attachDisabled = disabled || videoWork.busy || !supportsImages || remaining <= 0;

  // Whether the attach menu offers Paste — the menu is declarative, so the clipboard state has to
  // live in React rather than be probed in a tap handler. Refreshed on mount, on any foregrounded
  // clipboard change, and on app-foreground (a copy made in another app doesn't always raise a
  // change event, so returning to the app re-checks).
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

  React.useImperativeHandle(ref, () => ({
    dismissKeyboard: () => fieldRef.current?.blur(),
    // Focus without touching the text — used when the collapsed composer is revealed by a tap on
    // the transcript, so the keyboard opens on an intact draft.
    focus: (opts?: { atEnd?: boolean }) => {
      fieldRef.current?.focus();
      if (opts?.atEnd)
        fieldRef.current?.setNativeProps({
          selection: { start: valueRef.current.length, end: valueRef.current.length },
        });
    },
    // Set the field's text: from a suggestion pill (`focus` defaults on, so the keyboard opens
    // ready to edit or send — we never auto-submit), or when restoring a session's saved draft
    // on switch (`focus: false`, leaving the keyboard state untouched).
    setText: (t: string, opts?: { focus?: boolean }) => {
      valueRef.current = t;
      caretRef.current = t.length;
      setValue(t);
      setHasText(t.trim().length > 0);
      onChangeTextRef.current?.(t);
      if (opts?.focus !== false) fieldRef.current?.focus();
    },
  }));

  const chooseCommand = (name: string) => {
    const next = agentCommandCompletion(name, commandCatalog.commands);
    valueRef.current = next;
    caretRef.current = next.length;
    setValue(next);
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

  const savingSend = React.useRef(false);
  const liveSendDraft = React.useRef<{ key: string; images: ComposerImage[] } | null>(null);
  React.useLayoutEffect(() => {
    liveSendDraft.current = { key: draftKey, images };
    return () => { liveSendDraft.current = null; };
  }, [draftKey, draftAccount, images]);
  const submit = async () => {
    if (takeover.current || savingSend.current) return;
    setNotice(null);
    const v = valueRef.current.trim();
    try { validateReply?.(v); }
    catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Review the message reference before sending.' });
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
    if (liveSendDraft.current?.key !== draftKey || liveSendDraft.current.images !== images || useComputerDraftStore.getState().account !== draftAccount || valueRef.current.trim() !== v) return;
    try {
      savingSend.current = true;
      if (await onSubmit(v, images.length ? withPreparedImages(images) : undefined, later) === false) return;
    } catch (error) {
      setNotice({ text: error instanceof Error ? error.message : 'Review the message reference before sending.' });
      return;
    } finally { savingSend.current = false; }
    if (liveSendDraft.current?.key !== draftKey || liveSendDraft.current.images !== images || useComputerDraftStore.getState().account !== draftAccount || valueRef.current.trim() !== v) return;
    valueRef.current = '';
    setValue('');
    setHasText(false);
    setImages([]);
    onChangeTextRef.current?.('');
    useComputerDraftStore.getState().put(draftKey, { text: '' });
  };

  // The mic that opens a session: offered while the field is empty.
  // Never while one is open — the session's own waveform owns the composer then.
  const showMic = !!voice?.active && !hasContent && !inVoice;

  const ripple = { color: dark ? '#FFFFFF22' : '#00000018', borderless: true, radius: 22 };
  const stopButton = canStop ? (
    <Pressable
      onPress={onStop}
      hitSlop={HIT_SLOP}
      android_ripple={ripple}
      accessibilityRole="button"
      accessibilityLabel="Stop response">
      <SfIcon name="stop.circle.fill" size={28} color={COLORS[scheme].foreground} />
    </Pressable>
  ) : null;

  const attachActions: MenuAction[] = [
    { id: 'library', title: 'Gallery' },
    { id: 'files', title: 'Files' },
    { id: 'camera', title: 'Take Photo' },
    ...(canPaste ? [{ id: 'paste', title: 'Paste' }] : []),
  ];

  return (
    <View style={styles.stack}>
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
      {offerSwitch ? (
        <ComposerPanel testID="composer-provider-notice">
          <Text selectable style={{ fontSize: 14, color: COLORS[scheme].foreground }}>
            {`${availability.title}. ${PROVIDER_NAMES[alternative]} can carry on with this conversation; it gets the messages above.`}
          </Text>
          <Pressable accessibilityRole="button" onPress={() => onContinueWith(alternative)}>
            <Text style={{ color: accent }}>{`Continue with ${PROVIDER_NAMES[alternative]}`}</Text>
          </Pressable>
        </ComposerPanel>
      ) : null}
      {notice ? (
        <ComposerPanel testID="composer-notice">
          <Text selectable style={{ fontSize: 14, color: COLORS[scheme].foreground }}>{notice.text}</Text>
          {notice.connection ? (
            <Pressable accessibilityRole="button" onPress={() => router.push('/connect-computer')}>
              <Text style={{ color: accent }}>Connection details</Text>
            </Pressable>
          ) : null}
        </ComposerPanel>
      ) : null}
      <View
        testID="composer-input"
        style={[
          styles.card,
          {
            // `cardRaised` is Material's `surfaceContainerHigh`. It is painted unconditionally: the
            // iOS card is opaque behind its glass for the same reason, and with no glass here an
            // unpainted composer floating over a transcript is simply an unreadable one.
            backgroundColor: SURFACES[scheme].cardRaised,
          },
        ]}>
        {videoWork.status ? <View style={styles.thumbRow}>
          <Text style={styles.transcribing}>{videoWork.status}</Text>
          <Pressable accessibilityRole="button" onPress={videoWork.cancel} style={{ minHeight: 44, justifyContent: 'center' }}><Text style={styles.transcribing}>Cancel</Text></Pressable>
        </View> : null}
        {images.length > 0 ? (
          // Attached-photo strip above the field: each thumbnail carries a corner ✕ to drop it.
          <View style={styles.thumbRow}>
            {images.map((img) => (
              <View key={img.uri}>
                {img.file ? <FileAttachment attachment={img} size={thumbSize} /> : (
                <Pressable disabled={!img.video || videoWork.busy} onPress={() => img.video && playVideo(img.video.uri)} accessible={!!img.video} accessibilityLabel={img.video ? "Play attached video" : undefined} accessibilityRole={img.video ? "button" : undefined}>
                <RNImage
                  source={{ uri: img.uri }}
                  style={{ width: thumbSize, height: thumbSize, borderRadius: 10 }}
                  resizeMode="cover"
                />
                </Pressable>
                )}
                {img.video ? <Text style={styles.transcribing}>{Math.ceil(img.video.duration)}s · {(img.video.size / 1048576).toFixed(1)} MB</Text> : null}
                <Pressable
                  disabled={videoWork.busy}
                  onPress={() => removeImage(img.uri)}
                  hitSlop={HIT_SLOP}
                  accessibilityRole="button"
                  accessibilityLabel={img.file ? `Remove ${img.file.name}` : img.video ? "Remove video" : "Remove photo"}
                  style={styles.thumbClose}>
                  <SfIcon name="xmark.circle.fill" size={20} color="#FFFFFFEE" />
                </Pressable>
              </View>
            ))}
          </View>
        ) : null}

        {inVoice && stopping ? (
          // The tap landed and the capture is over; the engine is still unwinding its native
          // transcribe job. Standing in for the field keeps the composer from resizing twice, and
          // says plainly that the text is coming.
          <View style={styles.voiceBox}>
            <Text style={styles.transcribing}>Transcribing…</Text>
          </View>
        ) : inVoice && voice ? (
          // The session's standing UI, and the ONLY control in it. Travelling bars while listening,
          // settled and dimmed between turns — tap either way. It stays put through send/reply/speak:
          // you talk, hear the answer, and talk again without reopening anything.
          <View style={styles.voiceStack}>
            <RecordingWaveform
              color={accent}
              active={recording}
              onPress={() => {
                setVoiceHintSeen(true); // learned by doing — the hint has done its job
                voice.onToggle();
              }}
            />
            {/* Both actions here are gestures with nothing to look at, so the first session gets one
              line telling you the important half. Retired permanently the first time you stop a
              capture; after that the waveform gets the space back. */}
            {!voiceHintSeen ? (
              <Text style={styles.voiceHint}>Tap to stop · tap outside to cancel</Text>
            ) : null}
          </View>
        ) : (
          <TextInput
            ref={fieldRef}
            value={value}
            placeholder={placeholder}
            placeholderTextColor={MUTED_GRAY}
            multiline
            // Enter inserts a newline; submit is ONLY the ▲ button.
            submitBehavior="newline"
            cursorColor={accent}
            selectionColor={accent}
            underlineColorAndroid="transparent"
            editable={!disabled}
            onChangeText={(t) => {
              getSharedRoomClient()?.activity('input');
              setNotice(null);
              valueRef.current = t;
              setValue(t);
              setHasText(t.trim().length > 0);
              onChangeTextRef.current?.(t);
            }}
            style={[
              styles.field,
              role === 'code' && styles.codeField,
              { color: COLORS[scheme].foreground },
            ]}
          />
        )}

        {/* A voice session keeps its waveform controls; an active response can still be stopped. */}
        {inVoice ? (
          canStop ? (
            <View style={styles.controls}>
              <View style={styles.spacer} />
              {stopButton}
            </View>
          ) : null
        ) : (
          <View style={styles.controls}>
            {attachDisabled ? (
              // Cap reached (or a reply streaming): an inert, greyed + keeps the row's shape.
              <SfIcon name="plus.circle.fill" size={28} color={MUTED_GRAY} />
            ) : (
              <MenuView
                actions={attachActions}
                onPressAction={({ nativeEvent }) => {
                  if (nativeEvent.event === 'library')
                    void videoWork.pick('gallery', feature === 'code');
                  else if (nativeEvent.event === 'files') void videoWork.pick('files', feature === 'code');
                  else if (nativeEvent.event === 'camera') void takePhoto().then(addImages);
                  else if (nativeEvent.event === 'paste')
                    void pasteImageFromClipboard().then(addImages);
                }}>
                <View
                  accessibilityRole="button"
                  accessibilityLabel="Attachments"
                  style={styles.attach}>
                  <SfIcon name="plus.circle.fill" size={28} color={accent} />
                </View>
              </MenuView>
            )}
            {/* Cached model names stay visible offline. Automatic effort is kept in the picker. */}
            <Pressable
              onPress={() => {
                openModelSheet(role, modelContext ? { context: modelContext, provider: commandProvider, resume: commandSessionId } : undefined);
              }}
              accessibilityRole="button"
              accessibilityLabel={`Model and effort, ${modelLabel}${selectedEffort ? `, ${effortLabel(selectedEffort)}` : ''}`}
              testID="composer-model"
              android_ripple={{ color: dark ? '#FFFFFF1F' : '#0000000F' }}
              style={[styles.pill, { backgroundColor: dark ? '#FFFFFF1A' : '#0000000D' }]}>
              <Text
                numberOfLines={1}
                style={[
                  styles.pillLabel,
                  { color: daemonConfig ? COLORS[scheme].foreground : MUTED_GRAY },
                ]}>
                {modelLabel}
              </Text>
              {selectedEffort ? (
                <Text numberOfLines={1} style={{ fontSize: 14, color: MUTED_GRAY }}>
                  {effortLabel(selectedEffort)}
                </Text>
              ) : null}
            </Pressable>
            <View style={styles.spacer} />
            <View style={styles.sendControls}>
              {stopButton}
              {showMic && voice ? (
                // Opens the voice session and starts listening in one tap. Everything after that
                // happens on the waveform, so this button has no other states.
                <Pressable
                  onPress={voice.onOpen}
                  disabled={disabled}
                  hitSlop={HIT_SLOP}
                  android_ripple={ripple}
                  accessibilityRole="button"
                  accessibilityLabel={
                    voice.tierLabel ? `Talk to Lucid · ${voice.tierLabel} voice` : 'Talk to Lucid'
                  }>
                  <SfIcon name="waveform" size={28} color={accent} />
                </Pressable>
              ) : (
                <Pressable
                  onPress={() => submit()}
                  hitSlop={HIT_SLOP}
                  android_ripple={ripple}
                  accessibilityRole="button"
                  accessibilityLabel="Send message">
                  <SfIcon
                    name="arrow.up.circle.fill"
                    size={28}
                    color={hasContent && !disabled ? accent : MUTED_GRAY}
                  />
                </Pressable>
              )}
            </View>
          </View>
        )}
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  stack: { alignSelf: 'stretch', gap: 8 },
  /** The iOS geometry, read outside-in off its modifier chain: the card is inset 8 from each side
   *  and 6 from the bottom, and the content is inset 16 / 12 inside it. The outer inset is applied
   *  by the bottom stack in `lucidChat.android.tsx`, which also owns the keyboard lift. */
  card: {
    alignSelf: 'stretch',
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
    gap: 10,
    elevation: 3,
  },
  thumbRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  thumbClose: { position: 'absolute', top: -4, right: -4 },
  field: {
    minHeight: CONTROL_BOX + 8,
    maxHeight: FIELD_MAX_HEIGHT + 8,
    fontSize: 16,
    // Match the iOS field's extra inset while preserving the space available for text.
    padding: 4,
    textAlignVertical: 'center',
  },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  codeField: { minHeight: 56, lineHeight: 24, textAlignVertical: 'top' },
  sendControls: { flexDirection: 'row', alignItems: 'center', gap: 16 },
  spacer: { flex: 1 },
  attach: { alignItems: 'center', justifyContent: 'center' },
  pill: {
    flexDirection: 'row',
    flexShrink: 1,
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    overflow: 'hidden',
  },
  pillLabel: { fontSize: 14, flexShrink: 1 },
  transcribing: { fontSize: 16, color: MUTED_GRAY },
  voiceBox: { minHeight: VOICE_BOX, justifyContent: 'center' },
  voiceStack: { alignSelf: 'stretch', gap: 6 },
  wave: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    minHeight: VOICE_BOX,
  },
  waveBar: { width: WAVE_BAR_W, height: WAVE_BAR_H, borderRadius: WAVE_BAR_W / 2 },
  voiceHint: { fontSize: 12, color: MUTED_GRAY, textAlign: 'center' },
});
