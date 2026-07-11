import * as React from 'react';
import {
  HStack,
  Button,
  Image,
  TextField,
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
} from '@expo/ui/swift-ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';

const ICON_BLUE = '#0A84FF';
const MUTED_GRAY = '#8E8E93';
const STOP_RED = '#FF3B30';
const SURFACE = { light: '#FFFFFF', dark: '#1C1C1E' } as const;

/** The row's single-line height. A 28pt SF Symbol draws in a ~33pt view box while one line of
 *  text is ~22pt, so under `alignment="bottom"` the shorter field bottom-flushes against the
 *  taller icon and the slack piles up above the text. Boxing both to the same height makes
 *  bottom-flush and vertically-centred the same thing on line one; past that the field is the
 *  taller child and the box stops mattering. */
const CONTROL_BOX = 30;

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
  setText: (text: string) => void;
  focus: () => void;
};

/** Voice-mode wiring for the composer (#290): a mic button + the live interim transcript.
 *  Only supplied on the Ask Lucid pod; absent → the composer is text-only as before. */
export type ComposerVoice = {
  /** Voice mode is on → show the mic button. */
  active: boolean;
  /** Currently capturing → mic reads as a red stop, field shows the interim transcript. */
  recording: boolean;
  /** Live interim transcript to mirror into the field while recording. */
  partial: string;
  /** Tap the mic: start / stop-and-commit. */
  onMic: () => void;
};

export const LucidComposer = React.forwardRef<
  LucidComposerHandle,
  {
    placeholder: string;
    onSubmit: (text: string) => void;
    onStop?: () => void;
    disabled?: boolean;
    voice?: ComposerVoice;
  }
>(function LucidComposer({ placeholder, onSubmit, onStop, disabled = false, voice }, ref) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const textState = useNativeState('');
  const valueRef = React.useRef('');
  const fieldRef = React.useRef<TextFieldRef>(null);
  const canStop = disabled && !!onStop;

  // Mirror the interim transcript into the field WITHOUT focusing (so the keyboard stays down
  // while the user is speaking). When a capture ends the screen has already submitted the final
  // via onFinal, so clear the field. Guarded to voice mode so plain typing is never touched.
  const recording = voice?.recording ?? false;
  const partial = voice?.partial ?? '';
  React.useEffect(() => {
    if (!voice?.active) return;
    const next = recording ? partial : '';
    valueRef.current = next;
    textState.value = next;
  }, [voice?.active, recording, partial]); // eslint-disable-line react-hooks/exhaustive-deps

  React.useImperativeHandle(
    ref,
    () => ({
      dismissKeyboard: () => void fieldRef.current?.blur(),
      // Focus without touching the text — used when the collapsed compose button reveals
      // the composer, so the keyboard opens on an intact draft.
      focus: () => void fieldRef.current?.focus(),
      // Prefill the field from a suggestion pill (empty transcript) and focus so the
      // keyboard opens ready to edit or send — we don't auto-submit, so the user stays in control.
      setText: (t: string) => {
        valueRef.current = t;
        textState.value = t;
        void fieldRef.current?.focus();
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
    if (!v || disabled) return;
    onSubmit(v);
    valueRef.current = '';
    textState.value = '';
  };

  return (
    <HStack
      spacing={8}
      // Bottom, not center: the field is `axis="vertical"` and grows with the draft, and a
      // centered button drifts to the middle of a wrapped message. Not `lastTextBaseline` either
      // — the ▲ is a 28pt SF Symbol with its own baseline, so pinning it to the text's baseline
      // reserves room for the glyph's ascender and inflates the row by a phantom line.
      alignment="bottom"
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
      <TextField
        ref={fieldRef}
        text={textState}
        placeholder={recording ? 'Listening…' : placeholder}
        axis="vertical"
        onTextChange={(t) => {
          valueRef.current = t;
        }}
        modifiers={[textFieldStyle('plain'), frame({ maxWidth: Infinity, minHeight: CONTROL_BOX })]}
      />
      {/* Mic sits on the right next to send — a paired set of actions on the trailing edge. */}
      {voice?.active ? (
        <Button onPress={voice.onMic} modifiers={[buttonStyle('plain')]}>
          <Image
            systemName={recording ? 'stop.circle.fill' : 'mic.circle.fill'}
            size={28}
            color={recording ? STOP_RED : ICON_BLUE}
            modifiers={[frame({ height: CONTROL_BOX })]}
          />
        </Button>
      ) : null}
      <Button onPress={submit} modifiers={[buttonStyle('plain')]}>
        <Image
          systemName={canStop ? 'stop.circle.fill' : 'arrow.up.circle.fill'}
          size={28}
          color={canStop ? STOP_RED : disabled ? MUTED_GRAY : ICON_BLUE}
          modifiers={[frame({ height: CONTROL_BOX })]}
        />
      </Button>
    </HStack>
  );
});
