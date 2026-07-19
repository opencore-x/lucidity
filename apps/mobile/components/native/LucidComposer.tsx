import * as React from 'react';
import { AppState } from 'react-native';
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
  glassEffect,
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
} from '@/lib/ui/modifiers';
import { claudeModelLabel, effortLabel } from '@lucidity/shared';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useDaemonConfigStore } from '@/stores/daemonConfigStore';
import { useModelSheetStore } from '@/stores/modelSheetStore';
import {
  type ComposerImage,
  MAX_IMAGES,
  pickFromLibrary,
  takePhoto,
  hasClipboardImage,
  watchClipboardImage,
  pasteImageFromClipboard,
} from '@/lib/imageAttachments';

const ICON_BLUE = '#0A84FF';
const MUTED_GRAY = '#8E8E93';
const STOP_RED = '#FF3B30';
const SURFACE = { light: '#FFFFFF', dark: '#1C1C1E' } as const;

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
const WAVE_BAR_W = 3; // capsule width
const WAVE_BAR_H = 22; // base (crest) height; scaleEffect only ever shrinks from here, so it can't
// outgrow the CONTROL_BOX row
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
function RecordingWaveform({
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
        frame({ maxWidth: Infinity, minHeight: CONTROL_BOX }),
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
 * up for the next message). While a reply is streaming, the send button becomes a
 * stop button (if `onStop` is given) so a turn can be cancelled mid-flight.
 *
 * Exposes `dismissKeyboard()` via ref — the SwiftUI TextField owns the keyboard, so RN's
 * `Keyboard.dismiss()` can't resign it; callers (e.g. opening the fan wheel) blur it here.
 */
export type LucidComposerHandle = {
  dismissKeyboard: () => void;
  setText: (text: string, opts?: { focus?: boolean }) => void;
  focus: () => void;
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
  /** Throw away the utterance in progress, staying in the session. */
  onCancel: () => void;
  /** Leave the session and give the text field back. */
  onClose: () => void;
  /** Which voice engine is live — a small caption by the mic ("Basic" = Apple, "Advanced" = Whisper). */
  tierLabel?: string;
};

export const LucidComposer = React.forwardRef<
  LucidComposerHandle,
  {
    placeholder: string;
    onSubmit: (text: string, images?: ComposerImage[]) => void;
    onStop?: () => void;
    disabled?: boolean;
    voice?: ComposerVoice;
    /** Fires on every text change — typed, prefilled via `setText`, or cleared on send — so a
     *  caller can keep a per-session draft. */
    onChangeText?: (text: string) => void;
  }
>(function LucidComposer(
  { placeholder, onSubmit, onStop, disabled = false, voice, onChangeText },
  ref
) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  // The daemon's live model/effort (shared with the Daemon Settings screen). Null until the
  // config hydrates or when the Mac's daemon is offline → the pill shows a muted placeholder.
  const daemonConfig = useDaemonConfigStore((s) => s.config);
  const openModelSheet = useModelSheetStore((s) => s.open);
  const textState = useNativeState('');
  const valueRef = React.useRef('');
  const fieldRef = React.useRef<TextFieldRef>(null);
  const canStop = disabled && !!onStop;
  const recording = voice?.recording ?? false;
  const stopping = voice?.stopping ?? false;
  // The session owns the composer while it's open: the waveform stands in for the field and the
  // attach/model controls step aside for Cancel and Close. This is a mode, not a per-utterance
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
  // Held in a ref so the imperative handle's stable closures always call the latest callback.
  const onChangeTextRef = React.useRef(onChangeText);
  onChangeTextRef.current = onChangeText;

  const addImages = (picked: ComposerImage[]) => {
    if (!picked.length) return;
    setImages((prev) => [...prev, ...picked].slice(0, MAX_IMAGES));
  };
  const removeImage = (uri: string) => setImages((prev) => prev.filter((i) => i.uri !== uri));

  // Remaining free slots (per-turn cap). Drives the menu's picker limit and greys the trigger.
  const remaining = MAX_IMAGES - images.length;
  const attachDisabled = disabled || remaining <= 0;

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
      dismissKeyboard: () => void fieldRef.current?.blur(),
      // Focus without touching the text — used when the collapsed compose button reveals
      // the composer, so the keyboard opens on an intact draft.
      focus: () => void fieldRef.current?.focus(),
      // Set the field's text: from a suggestion pill (`focus` defaults on, so the keyboard opens
      // ready to edit or send — we never auto-submit), or when restoring a session's saved draft
      // on switch (`focus: false`, leaving the keyboard state untouched).
      setText: (t: string, opts?: { focus?: boolean }) => {
        valueRef.current = t;
        textState.value = t;
        setHasText(t.trim().length > 0);
        onChangeTextRef.current?.(t);
        if (opts?.focus !== false) void fieldRef.current?.focus();
      },
    }),
    []
  );

  const submit = () => {
    if (canStop) {
      onStop?.();
      return;
    }
    const v = valueRef.current.trim();
    // Send on text OR attachments — an image with no caption is a valid "look at this".
    if ((!v && images.length === 0) || disabled) return;
    onSubmit(v, images.length ? images : undefined);
    valueRef.current = '';
    textState.value = '';
    setHasText(false);
    setImages([]);
    onChangeTextRef.current?.(''); // sent → the saved draft clears with the field
  };

  // The mic that opens a session: offered while the field is empty and no reply is streaming.
  // Never while one is open — the session's own row owns the composer then.
  const showMic = !canStop && !!voice?.active && !hasContent && !inVoice;
  // The tap control for every other state: a streaming reply's Stop, otherwise Send (blue with
  // content, muted grey when empty so it reads as inert).
  const trailing: {
    icon: 'stop.circle.fill' | 'arrow.up.circle.fill';
    color: string;
    onPress: () => void;
  } = canStop
    ? { icon: 'stop.circle.fill', color: STOP_RED, onPress: submit }
    : {
        icon: 'arrow.up.circle.fill',
        color: hasContent ? ICON_BLUE : MUTED_GRAY,
        onPress: submit,
      };

  return (
    <VStack
      spacing={10}
      alignment="leading"
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 16, vertical: 12 }),
        background(SURFACE[scheme], shapes.roundedRectangle({ cornerRadius: 22 })),
        // interactive: the glass springs/shimmers and tracks touch (press-hold-swipe),
        // like the Claude Code iOS input — a live material instead of a flat card.
        glassEffect({
          glass: { variant: 'regular', interactive: true },
          shape: 'roundedRectangle',
          cornerRadius: 22,
        }),
        padding({ leading: 8, trailing: 8, bottom: 6 }),
      ]}>
      {images.length > 0 ? (
        // Attached-photo strip above the field: each thumbnail carries a corner ✕ to drop it.
        <HStack spacing={8} modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
          {images.map((img) => (
            <ZStack key={img.uri} alignment="topTrailing">
              <Image
                uiImage={img.uri}
                modifiers={[
                  resizable(),
                  aspectRatio({ contentMode: 'fill' }),
                  frame({ width: THUMB, height: THUMB }),
                  clipShape('roundedRectangle', 10),
                ]}
              />
              <Button onPress={() => removeImage(img.uri)} modifiers={[buttonStyle('plain')]}>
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
          modifiers={[frame({ maxWidth: Infinity, minHeight: CONTROL_BOX, alignment: 'leading' })]}>
          <Text modifiers={[font({ size: 16 }), foregroundStyle(MUTED_GRAY)]}>Transcribing…</Text>
          <Spacer />
        </HStack>
      ) : inVoice && voice ? (
        // The session's standing UI. Travelling bars while listening, settled and dimmed between
        // turns — tap either way. It stays put through send/reply/speak, which is the whole point:
        // you talk, hear the answer, and talk again without reopening anything.
        <RecordingWaveform color={ICON_BLUE} active={recording} onPress={voice.onToggle} />
      ) : (
        <TextField
          ref={fieldRef}
          text={textState}
          placeholder={placeholder}
          axis="vertical"
          onTextChange={(t) => {
            valueRef.current = t;
            setHasText(t.trim().length > 0);
            onChangeTextRef.current?.(t);
          }}
          modifiers={[
            textFieldStyle('plain'),
            frame({ maxWidth: Infinity, minHeight: CONTROL_BOX }),
          ]}
        />
      )}
      <HStack spacing={8} alignment="center" modifiers={[frame({ maxWidth: Infinity })]}>
        {inVoice && voice ? (
          // The session's own row, replacing attach/model/send for as long as it's open: discard
          // this utterance on the left, which engine is listening in the middle, leave on the right.
          // Close is deliberately the only way out — the waveform tap now means "send and keep
          // going", so without it there'd be nothing that ends the mode.
          <React.Fragment>
            <Button onPress={voice.onCancel} modifiers={[buttonStyle('plain')]}>
              <Text modifiers={[font({ size: 15 }), foregroundStyle(MUTED_GRAY)]}>Cancel</Text>
            </Button>
            <Spacer />
            {voice.tierLabel ? (
              <Text modifiers={[font({ size: 12 }), foregroundStyle(MUTED_GRAY)]}>
                {voice.tierLabel}
              </Text>
            ) : null}
            <Spacer />
            <Button onPress={voice.onClose} modifiers={[buttonStyle('plain')]}>
              <Image
                systemName="xmark.circle.fill"
                size={28}
                color={MUTED_GRAY}
                modifiers={micHitSlop()}
              />
            </Button>
          </React.Fragment>
        ) : (
          <React.Fragment>
            {!inVoice ? (
              attachDisabled ? (
                // Cap reached (or a reply streaming): an inert, greyed + keeps the row's shape.
                <Image systemName="plus.circle.fill" size={28} color={MUTED_GRAY} />
              ) : (
                // Tap the + for a dropdown of image sources — a native menu anchored to the button
                // (ChatGPT-style), not a bottom action sheet. Each item downscales to JPEG before it
                // lands in state. Paste only appears when the clipboard holds an image.
                <Menu
                  label={<Image systemName="plus.circle.fill" size={28} color={ICON_BLUE} />}
                  modifiers={[buttonStyle('plain')]}>
                  <Button
                    label="Photo Library"
                    systemImage="photo.on.rectangle"
                    onPress={() => void pickFromLibrary(remaining).then(addImages)}
                  />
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
              )
            ) : null}
            {/* Model/effort pill (like the Claude iOS composer). Reads the daemon's live model +
            effort; tap to open the picker sheet. Muted, inert placeholder until config loads
            or when the daemon is offline. Hidden in a voice session, like the attach button. */}
            {!inVoice ? (
              <Button
                onPress={() => {
                  if (daemonConfig) openModelSheet();
                }}
                modifiers={[buttonStyle('plain')]}>
                <HStack
                  spacing={5}
                  modifiers={[
                    padding({ horizontal: 12, vertical: 6 }),
                    background(scheme === 'dark' ? '#FFFFFF1A' : '#0000000D', shapes.capsule()),
                  ]}>
                  <Text
                    modifiers={
                      daemonConfig
                        ? [font({ size: 14 })]
                        : [font({ size: 14 }), foregroundStyle(MUTED_GRAY)]
                    }>
                    {daemonConfig ? claudeModelLabel(daemonConfig.model) : 'Model'}
                  </Text>
                  {daemonConfig ? (
                    <Text modifiers={[font({ size: 14 }), foregroundStyle(MUTED_GRAY)]}>
                      {effortLabel(daemonConfig.effort)}
                    </Text>
                  ) : null}
                </HStack>
              </Button>
            ) : null}
            <Spacer />
            {/* Which voice engine is live, captioned by the mic (not while typing or streaming). */}
            {showMic && voice?.tierLabel ? (
              <Text modifiers={[font({ size: 12 }), foregroundStyle(MUTED_GRAY)]}>
                {voice.tierLabel}
              </Text>
            ) : null}
            {showMic && voice ? (
              // Opens the voice session and starts listening in one tap. Everything after that happens
              // on the waveform and the session's own row, so this button has no other states.
              <Button onPress={voice.onOpen} modifiers={[buttonStyle('plain')]}>
                <Image
                  systemName="mic.circle.fill"
                  size={28}
                  color={ICON_BLUE}
                  modifiers={micHitSlop()}
                />
              </Button>
            ) : (
              <Button onPress={trailing.onPress} modifiers={[buttonStyle('plain')]}>
                <Image systemName={trailing.icon} size={28} color={trailing.color} />
              </Button>
            )}
          </React.Fragment>
        )}
      </HStack>
    </VStack>
  );
});
