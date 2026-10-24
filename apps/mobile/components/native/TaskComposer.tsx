import { useCommentMentionSuggestions, completeCommentMention } from '@/hooks/useCommentMentionSuggestions';
import { CommentMentionSuggestions } from '@/components/TaskSheet/CommentMentionSuggestions';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';
import * as React from 'react';
import { Alert, Keyboard } from 'react-native';
import {
  HStack,
  VStack,
  Spacer,
  Button,
  Image,
  Text,
  TextField,
  useNativeState,
  ProgressView,
} from '@expo/ui/swift-ui';
import type { TextFieldRef } from '@expo/ui/swift-ui';
import {
  frame,
  padding,
  glassEffect,
  buttonStyle,
  textFieldStyle,
  background,
  contentShape,
  font,
  foregroundStyle,
  shapes,
  disabled,
  accessibilityLabel,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useEnvStore } from '@/stores/envStore';
import { useQuickAdd, type QuickAddConfig } from '@/hooks/useQuickAdd';
import type { QuickAddDraft } from '@/lib/quickAdd';
import { QuickAddBar } from './QuickAddBar';

const MUTED_GRAY = '#8E8E93';
const ICON_BLUE = '#0A84FF';
const STOP_RED = '#FF3B30';
// Opaque card drawn behind the glass for the inline composers, which float over a
// transparent list host (the in-sheet composer sits on the opaque sheet, so it opts out).
const COMPOSER_SURFACE = { light: '#FFFFFF', dark: '#1C1C1E' } as const;
/** Min height for the field's single-line state — see the same constant in LucidComposer — so an
 *  empty composer reads as one comfortable text row before the controls sit beneath it. */
const CONTROL_BOX = 30;
/** Apple's minimum comfortable target; the mic draws at 26pt. Same trick as LucidComposer's
 *  `micHitSlop` (which explains it at length): size the frame up, make all of it hit-testable,
 *  then pull the layout footprint back with negative padding so the row geometry is unchanged. */
const HIT_BOX = 44;
const micHitSlop = () => [
  frame({ width: HIT_BOX, height: HIT_BOX }),
  contentShape(shapes.rectangle()),
  padding({ all: -(HIT_BOX - CONTROL_BOX) / 2 }),
];

/** Dictation appends to whatever is already in the field rather than replacing it, so you can type
 *  half a title and speak the rest (or dictate twice). */
const join = (base: string, add: string) => (base ? `${base.replace(/\s+$/, '')} ${add}` : add);

/**
 * Shared floating glass composer (✕ / multiline TextField / mic / ▲). Pinned at the bottom
 * of its host so SwiftUI's keyboard avoidance floats it just above the keyboard —
 * the same pattern used for "Add Subtask"/"Add Comment" in the task sheet, reused on
 * the project / Today / Inbox lists for inline task entry.
 *
 * Must be rendered inside a `Host` (or a SwiftUI sheet) as the trailing child of a
 * VStack so it hugs the bottom. Multiline: Enter inserts a newline; submit is ONLY
 * the ▲ button. After sending — or on blur (abandon) — it calls `onClose`, which
 * dismisses the bar and the keyboard.
 *
 * `persistent` turns it into a chat input instead (the DM thread): the composer is the
 * screen's permanent bottom bar, so there is no ✕, no autofocus and no close-on-blur, and
 * a send clears the field in place rather than dismissing anything. Everything else — the
 * glass, the stacked layout, the mic — is identical, which is the point of the flag.
 *
 * The mic is wired here rather than passed in from each screen, the way LucidComposer takes a
 * `voice` prop: there are eight call sites and every one of them wants identical behaviour, so a
 * prop would be the same hook copied eight times. Unlike the chat composers, a final transcript
 * lands IN THE FIELD instead of submitting — a misheard task title you can fix before it becomes a
 * row beats one you have to go and delete.
 */
export function TaskComposer({
  placeholder,
  initialText = '',
  onSubmit,
  onClose,
  surface = false,
  persistent = false,
  bottomInset = 0,
  onChangeText,
  quickAdd,
  mentionTaskId,
  mentionLucid = false,
}: {
  placeholder: string;
  mentionTaskId?: string;
  mentionLucid?: boolean;
  initialText?: string;
  /** With `quickAdd`, `text` is the first paragraph's title. `draft` carries the description
   *  and recognised due date and project. */
  onSubmit: (text: string, draft?: QuickAddDraft) => void | Promise<void>;
  /** Dismiss the bar. Never called when `persistent` — there's nothing to dismiss. */
  onClose?: () => void;
  surface?: boolean;
  /** Clearance for tab chrome while the software keyboard is hidden. */
  bottomInset?: number;
  /** Stay mounted and clear after a send instead of closing. See the note above. */
  persistent?: boolean;
  /** Every change to the value — typed, dictated, or cleared by a send. The chat uses it to
   *  fire its typing ping (which throttles itself, so this doesn't need to). */
  onChangeText?: (text: string) => void;
  /** Recognise dates, times and `#project` while typing (Lucidity #459). Task composers only. */
  quickAdd?: QuickAddConfig;
}) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const [keyboardUp, setKeyboardUp] = React.useState(Keyboard.isVisible());
  React.useEffect(() => {
    const show = Keyboard.addListener('keyboardWillShow', () => setKeyboardUp(true));
    const hide = Keyboard.addListener('keyboardWillHide', () => setKeyboardUp(false));
    return () => {
      show.remove();
      hide.remove();
    };
  }, []);
  const textState = useNativeState(initialText);
  const valueRef = React.useRef(initialText);
  const voiceMode = useEnvStore((s) => s.voiceMode);

  /** What the field held when the current capture opened — dictation is appended to it. */
  const baseRef = React.useRef(initialText);
  const stateRef = React.useRef(textState);
  const fieldRef = React.useRef<TextFieldRef>(null);
  /** Drives the trailing control: an empty composer has nothing to send, so the mic takes that
   *  slot. Tracked in React (not just `valueRef`) so the button swaps as you type. */
  const [hasText, setHasText] = React.useState(!!initialText.trim());
  /** The value again, as React state, for quick add to parse. The field itself never needs it. */
  const [text, setText] = React.useState(initialText);
  /** A chip's popover is open. It takes focus from the field, which must not close the bar. */
  const pickerRef = React.useRef(false);
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  // Held in a ref so `write`'s stable closure always calls the latest callback.
  const onChangeTextRef = React.useRef(onChangeText);
  onChangeTextRef.current = onChangeText;

  /** Write dictated text into the field. The caret is moved to the end explicitly: setting the
   *  field's text doesn't carry it, so without this the words land *around* a caret parked wherever
   *  it was when you started talking, which reads as the field being stuck. It also leaves you
   *  positioned to keep typing where the sentence ended. */
  const write = React.useCallback((next: string) => {
    valueRef.current = next;
    setText(next);
    stateRef.current.value = next;
    onChangeTextRef.current?.(next);
    void fieldRef.current?.setSelection(next.length, next.length);
  }, []);

  /** Quick add rewriting the words (a # completion, or a chip changed to another date or
   *  project). Same bookkeeping as a dictated result landing. */
  const rewrite = React.useCallback(
    (next: string) => {
      write(next);
      setHasText(next.trim().length > 0);
      baseRef.current = next;
    },
    [write]
  );
  const recognised = useQuickAdd(text, quickAdd, rewrite);
  const mentions = useCommentMentionSuggestions(mentionTaskId, text, mentionLucid);

  const voice = useVoiceInput({
    enabled: voiceMode,
    onFinal: (t) => {
      const next = join(baseRef.current, t);
      write(next);
      setHasText(next.trim().length > 0);
      // A second dictation appends to the first rather than overwriting it.
      baseRef.current = next;
    },
  });

  // True from the opening tap until the transcript has landed. Read by the blur handler below,
  // which fires outside render — hence a ref rather than the state it mirrors.
  const busy = voice.recording || voice.opening || voice.stopping;
  const busyRef = React.useRef(busy);
  React.useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  useNativeTextChange(textState, (next) => {
    valueRef.current = next;
    setText(next);
    setHasText(next.trim().length > 0);
    onChangeTextRef.current?.(next);
    if (!busyRef.current) baseRef.current = next;
  });

  React.useEffect(() => {
    if (voice.error) Alert.alert('Voice', voice.error);
  }, [voice.error]);

  // Stream the interim transcript into the field so you watch the title being written. The chat
  // composers swap in a waveform instead, but that would mean unmounting this field mid-capture —
  // and this composer closes on blur, so losing the field is losing the composer.
  const { partial, recording } = voice;
  React.useEffect(() => {
    if (!recording || !partial) return;
    write(join(baseRef.current, partial));
  }, [partial, recording, write]);

  const submit = async () => {
    if (submittingRef.current) return;
    // Sending mid-dictation takes what's landed so far and drops the rest — the field is about to
    // be emptied (or unmounted), so a capture left running would keep the mic hot with nowhere to
    // put the words.
    if (busyRef.current) voice.cancel();
    const v = textState.get().trim();
    const draft = v && recognised ? recognised.draft(v) : undefined;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      if (v) await onSubmit(draft?.title ?? v, draft);
    } catch (error) {
      Alert.alert('Could not save', error instanceof Error ? error.message : 'Your text is kept here. Try again.');
      return;
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
    if (!persistent) {
      onClose?.();
      return;
    }
    // A chat composer isn't going anywhere, so it has to reset itself — the transient one is
    // about to be unmounted by `onClose` and never needs to. Focus is untouched, which keeps
    // the keyboard up for the next message.
    write('');
    setHasText(false);
    baseRef.current = '';
  };

  const close = () => {
    if (submittingRef.current) return;
    if (busyRef.current) voice.cancel();
    onClose?.();
  };

  const startDictation = () => {
    baseRef.current = valueRef.current;
    voice.openSession();
  };

  // The mic sits in the send button's slot rather than beside it: an empty composer has nothing to
  // send, so a ▲ there is an inert control taking the one position the eye already goes to. Text in
  // the field hands the slot back to send — except during a capture, which owns it whatever has
  // landed so far, or the button would turn into ▲ under your thumb as the first words arrive.
  const voiceReady = voiceMode && voice.supported === true;
  const showMic = voiceReady && (busy || !hasText);

  return (
    <VStack
      spacing={10}
      alignment="leading"
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 16, vertical: 12 }),
        // Inline composers float over a transparent list host, so the glass has nothing
        // opaque behind it and reads as "no background". An explicit surface gives it a
        // visible card; in the task sheet the opaque sheet already does this (surface off).
        ...(surface
          ? [background(COMPOSER_SURFACE[scheme], shapes.roundedRectangle({ cornerRadius: 22 }))]
          : []),
        // Rounded rectangle (not capsule) so multi-line text doesn't bleed past the
        // rounded ends; cornerRadius keeps it soft for a single line too. interactive:
        // the glass springs/shimmers and tracks touch (press-hold-swipe) like a live material.
        glassEffect({ glass: { variant: 'regular', interactive: true }, shape: 'roundedRectangle', cornerRadius: 22 }),
        padding({ leading: 8, trailing: 8, bottom: 6 + (keyboardUp ? 0 : bottomInset) }),
      ]}>
      {/* Stacked like LucidComposer: the field owns the full width and grows upward, and the ✕ / ▲
          controls sit on their own row beneath it — so a wrapped title never runs behind them. */}
      {mentions.visible ? <CommentMentionSuggestions {...mentions} onSelect={(handle) => {
        rewrite(completeCommentMention(textState.get(), handle));
        void fieldRef.current?.focus();
      }} /> : null}
      <TextField
        ref={fieldRef}
        text={textState}
        // The transient bar is opened by a tap and wants the keyboard immediately; a chat
        // input is already there when you arrive, and Messages doesn't grab focus either.
        autoFocus={!persistent}
        placeholder={placeholder}
        axis="vertical"
        onFocusChange={(focused) => {
          if (mentionTaskId) return;
          // Blur is "tapped away, abandon this" — EXCEPT while a capture is live, where the field
          // losing focus is at least as likely to be the mic button or the audio session as it is
          // to be the user. Closing on it would dismiss the composer, and the transcript with it,
          // the instant you started talking. The ✕ is the deliberate way out mid-dictation.
          if (!persistent && !focused && !busyRef.current && !pickerRef.current && !submittingRef.current) onClose?.();
        }}
        modifiers={[textFieldStyle('plain'), disabled(submitting), frame({ maxWidth: Infinity, minHeight: CONTROL_BOX })]}
      />
      {recognised ? (
        <QuickAddBar
          quickAdd={recognised}
          scheme={scheme}
          onComplete={(project) => rewrite(recognised.complete(valueRef.current, project))}
          onPickerChange={(open) => {
            pickerRef.current = open;
            // Back to typing where they left off once the popover is gone.
            if (!open) void fieldRef.current?.focus();
          }}
        />
      ) : null}
      <HStack spacing={8} alignment="center" modifiers={[frame({ maxWidth: Infinity })]}>
        {/* Nothing to close in chat mode. The way out of a dictation there is the stop button
            the mic turns into, which lands the transcript in the field. */}
        {persistent ? null : (
          <Button onPress={close} modifiers={[buttonStyle('plain')]}>
            <Image systemName="xmark.circle.fill" size={26} color={MUTED_GRAY} />
          </Button>
        )}
        <Spacer />
        {submitting ? <ProgressView /> : voice.stopping ? (
          // The capture is over and the engine is unwinding its native job. Say so, rather than
          // leaving a control that looks tappable but is inert for the ~1s it takes.
          <Text modifiers={[font({ size: 13 }), foregroundStyle(MUTED_GRAY)]}>Transcribing…</Text>
        ) : showMic ? (
          <Button
            onPress={voice.recording || voice.opening ? voice.toggle : startDictation}
            modifiers={[buttonStyle('plain')]}>
            <Image
              systemName={voice.recording ? 'stop.circle.fill' : 'waveform'}
              size={28}
              // Dimmed while the mic is still opening: nothing said in that window is captured, so
              // it must not look like it's listening.
              color={voice.recording ? STOP_RED : voice.opening ? MUTED_GRAY : ICON_BLUE}
              modifiers={micHitSlop()}
            />
          </Button>
        ) : (
          <Button onPress={submit} modifiers={[buttonStyle('plain'), accessibilityLabel(persistent ? 'Send message' : mentionTaskId ? 'Send comment' : 'Save task')]}>
            {/* Muted when empty — only reachable with voice off or unavailable, where the row would
                otherwise have no trailing control at all. */}
            <Image
              systemName="arrow.up.circle.fill"
              size={28}
              color={hasText ? ICON_BLUE : MUTED_GRAY}
              modifiers={micHitSlop()}
            />
          </Button>
        )}
      </HStack>
    </VStack>
  );
}
