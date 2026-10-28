import * as React from 'react';
import { ActivityIndicator, Alert, Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useVoiceInput } from '@/hooks/useVoiceInput';
import { useEnvStore } from '@/stores/envStore';
import { COLORS } from '@/lib/theme';
import { ANDROID_ACCENT, SURFACES } from '@/lib/androidTheme';
import { useQuickAdd, type QuickAddConfig } from '@/hooks/useQuickAdd';
import type { QuickAddDraft } from '@/lib/quickAdd';
import { QuickAddBar } from './QuickAddBar';
import { useCommentMentionSuggestions, completeCommentMention } from '@/hooks/useCommentMentionSuggestions';

const MUTED_GRAY = '#8E8E93';
/** Stays a literal red on a greyscale app because it is not an accent: it means "this is
 *  recording and tapping stops it", the same way `lucidChat`'s interrupt fab does. */
const STOP_RED = '#FF3B30';

/** Min height for the field's single-line state, same constant and same reason as iOS: an empty
 *  composer reads as one comfortable text row before the controls sit beneath it. */
const CONTROL_BOX = 30;
/** A dictated paragraph would otherwise grow the bar until it owned the screen. iOS has no cap
 *  because the SwiftUI field is inside a sheet that scrolls; this one is docked, so it scrolls
 *  internally past about six lines instead. */
const FIELD_MAX_HEIGHT = 140;
/** The `padding({ bottom: 6 })` on the iOS glass, kept so the bar clears the screen edge in the
 *  moment before the keyboard arrives. */
const BOTTOM_GAP = 6;
/** iOS sizes the mic's frame up and pulls the layout back with negative padding (see the
 *  original `micHitSlop`). React Native has `hitSlop`, which grows the target without touching
 *  the row geometry at all, so the trick is not needed here. */
const HIT_SLOP = 10;

/** Dictation appends to whatever is already in the field rather than replacing it, so you can type
 *  half a title and speak the rest (or dictate twice). */
const join = (base: string, add: string) => (base ? `${base.replace(/\s+$/, '')} ${add}` : add);

/**
 * Android twin of the inline task composer (✕ / multiline field / mic / ▲).
 *
 * This is the control that creates tasks everywhere in the app, so the behaviour is ported
 * whole and only the material changes: a Material tonal bar with a ripple on each control
 * instead of an interactive `glassEffect`. Everything the iOS file reasons about at length
 * (dictation appending rather than replacing, the mic owning the send slot while a capture is
 * live, blur meaning "abandon" except mid-capture, `persistent` turning it into a chat input)
 * is the same here, and the comments that record those decisions are kept with it.
 *
 * Three things genuinely differ.
 *
 * `useNativeState` is not imported. On iOS it hands SwiftUI a SharedObject the field observes
 * directly, so writes never re-render React; there is no such thing on Android, so the field is
 * a plain controlled `TextInput` over `useState` with `valueRef` still carrying the value for
 * the callbacks that run outside render.
 *
 * The caret is parked with the `TextInput`'s own `setSelection`, which is the RN half of the
 * `TextFieldRef` the iOS file holds. It has to happen in an effect rather than inside `write`:
 * the field has not seen the new text at the moment `write` runs, so a `setSelection` there
 * clamps to the OLD length and the words land around a caret parked wherever it was.
 *
 * Keyboard avoidance is ours to do. SwiftUI floats the composer above the keyboard for free and
 * `adjustResize` used to do the same on Android, but `edgeToEdgeEnabled=true` means the window
 * is no longer resized for the IME, so a bar docked at the bottom would sit behind the keys.
 * See `measureLift` for why it is measured rather than assumed.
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
  replyContext,
}: {
  placeholder: string;
  mentionTaskId?: string;
  mentionLucid?: boolean;
  replyContext?: { label: string; onCancel: () => void };
  initialText?: string;
  /** With `quickAdd`, `text` is the first paragraph's title. `draft` carries the description
   *  and recognised due date and project. */
  onSubmit: (text: string, draft?: QuickAddDraft) => void | Promise<void>;
  /** Dismiss the bar. Never called when `persistent`, there is nothing to dismiss. */
  onClose?: () => void;
  surface?: boolean;
  /** Clearance for tab chrome while the software keyboard is hidden. */
  bottomInset?: number;
  /** Stay mounted and clear after a send instead of closing. See the note above. */
  persistent?: boolean;
  /** Every change to the value: typed, dictated, or cleared by a send. The chat uses it to
   *  fire its typing ping (which throttles itself, so this doesn't need to). */
  onChangeText?: (text: string) => void;
  /** Recognise dates, times and `#project` while typing (Lucidity #459). Task composers only. */
  quickAdd?: QuickAddConfig;
}) {
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  const dark = scheme === 'dark';
  const accent = ANDROID_ACCENT[scheme];
  const [value, setValue] = React.useState(initialText);
  const valueRef = React.useRef(initialText);
  const voiceMode = useEnvStore((s) => s.voiceMode);

  /** What the field held when the current capture opened. Dictation is appended to it. */
  const baseRef = React.useRef(initialText);
  const fieldRef = React.useRef<TextInput>(null);
  /** Drives the trailing control: an empty composer has nothing to send, so the mic takes that
   *  slot. Tracked in React (not just `valueRef`) so the button swaps as you type. */
  const [hasText, setHasText] = React.useState(!!initialText.trim());
  /** A chip's menu or dialog is open. Same guard as iOS: it must not read as abandoning the bar. */
  const pickerRef = React.useRef(false);
  const [submitting, setSubmitting] = React.useState(false);
  const submittingRef = React.useRef(false);
  // Held in a ref so `write`'s stable closure always calls the latest callback.
  const onChangeTextRef = React.useRef(onChangeText);
  onChangeTextRef.current = onChangeText;

  /** Where a programmatic write wants the caret, applied by the effect below once the commit
   *  carrying that text has actually reached the field. */
  const caretRef = React.useRef<number | null>(null);

  /** Write dictated text into the field. The caret is moved to the end explicitly: setting the
   *  field's text doesn't carry it, so without this the words land *around* a caret parked
   *  wherever it was when you started talking, which reads as the field being stuck. It also
   *  leaves you positioned to keep typing where the sentence ended. */
  const write = React.useCallback((next: string) => {
    valueRef.current = next;
    caretRef.current = next.length;
    setValue(next);
    onChangeTextRef.current?.(next);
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
  const recognised = useQuickAdd(value, quickAdd, rewrite);
  const mentions = useCommentMentionSuggestions(mentionTaskId, value, mentionLucid);

  React.useEffect(() => {
    const at = caretRef.current;
    if (at == null) return;
    caretRef.current = null;
    fieldRef.current?.setSelection(at, at);
  });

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
  // which fires outside render, hence a ref rather than the state it mirrors.
  const busy = voice.recording || voice.opening || voice.stopping;
  const busyRef = React.useRef(busy);
  React.useEffect(() => {
    busyRef.current = busy;
  }, [busy]);

  React.useEffect(() => {
    if (voice.error) Alert.alert('Voice', voice.error);
  }, [voice.error]);

  // Stream the interim transcript into the field so you watch the title being written. The chat
  // composers swap in a waveform instead, but that would mean unmounting this field mid-capture,
  // and this composer closes on blur, so losing the field is losing the composer.
  const { partial, recording } = voice;
  React.useEffect(() => {
    if (!recording || !partial) return;
    write(join(baseRef.current, partial));
  }, [partial, recording, write]);

  // How far the bar has to rise to clear the keyboard.
  const [lift, setLift] = React.useState(0);
  const rootRef = React.useRef<View>(null);
  const bottomOffset = BOTTOM_GAP + Math.max(lift, bottomInset);

  /**
   * Measure the overlap rather than lifting by the keyboard's height.
   *
   * Two layouts have to come out right and they want opposite answers. Under edge-to-edge the
   * window is not resized for the IME, so the bar is behind the keys and the lift is the whole
   * keyboard; if anything ever does resize the window again (an OS or a flag change), the bar is
   * already clear and lifting would strand it a keyboard's height up the screen. Measuring
   * settles it either way, since a bar that is already above the keys measures no overlap.
   *
   * `y` is where the bar sits WITH the current offset applied, so the offset goes back on to get
   * its resting position. Without that the second measurement of a session (an emoji panel, a
   * keyboard that changes height) would fight the first. It is read through the updater rather
   * than off a ref so it is React's own value, not one a render might not have caught up to.
   */
  const measureLift = React.useCallback((keyboardTop: number) => {
    rootRef.current?.measureInWindow((_x, y, _w, h) => {
      setLift((applied) =>
        Math.max(0, y + h + BOTTOM_GAP + Math.max(applied, bottomInset) - keyboardTop)
      );
    });
  }, [bottomInset]);

  React.useEffect(() => {
    // Android has no `will` events, so this is `did` on both edges.
    const show = Keyboard.addListener('keyboardDidShow', (e) =>
      measureLift(e.endCoordinates.screenY)
    );
    const hide = Keyboard.addListener('keyboardDidHide', () => setLift(0));
    return () => {
      show.remove();
      hide.remove();
    };
  }, [measureLift]);

  // The keyboard can already be up when this mounts (the chat composer on a screen you came
  // back to), and `keyboardDidShow` will not fire again for it. Layout is also the first moment
  // there is a frame to measure at all, and re-measuring as the field grows costs nothing: the
  // bar's bottom edge is pinned, so the answer is the same one.
  const onLayout = React.useCallback(() => {
    if (!Keyboard.isVisible()) return;
    const metrics = Keyboard.metrics();
    if (metrics) measureLift(metrics.screenY);
  }, [measureLift]);

  const submit = async () => {
    if (submittingRef.current) return;
    // Sending mid-dictation takes what's landed so far and drops the rest. The field is about to
    // be emptied (or unmounted), so a capture left running would keep the mic hot with nowhere to
    // put the words.
    if (busyRef.current) voice.cancel();
    const v = valueRef.current.trim();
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
    // A chat composer isn't going anywhere, so it has to reset itself. The transient one is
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
  // the field hands the slot back to send, except during a capture, which owns it whatever has
  // landed so far, or the button would turn into ▲ under your thumb as the first words arrive.
  const voiceReady = voiceMode && voice.supported === true;
  const showMic = voiceReady && (busy || !hasText);
  const ripple = { color: dark ? '#FFFFFF22' : '#00000018', borderless: true, radius: 22 };

  return (
    <View
      ref={rootRef}
      onLayout={onLayout}
      style={[
        styles.bar,
        {
          // `cardRaised` is Material's `surfaceContainerHigh`, one step above the card the
          // grouped list draws underneath. It is painted whatever `surface` says: that prop
          // exists on iOS because the glass needs something opaque behind it on a transparent
          // host and does not in the task sheet, and with no glass here an unpainted bar is
          // simply an invisible one. What `surface` still decides is the shadow, below.
          backgroundColor: SURFACES[scheme].cardRaised,
          marginBottom: bottomOffset,
          // A bar floating over a list sits higher than one docked on the sheet or the chat
          // transcript it belongs to. Both cast something: on the light scheme `cardRaised` is
          // white on a white page, so the shadow is the only edge the bar has.
          elevation: surface ? 4 : 2,
        },
      ]}>
      {replyContext ? <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <Text numberOfLines={2} style={{ flex: 1, color: COLORS[scheme].foreground, fontSize: 15 }}>{replyContext.label}</Text>
        <Pressable accessibilityRole="button" accessibilityLabel="Cancel reply" onPress={replyContext.onCancel}
          style={{ minWidth: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' }}>
          <SfIcon name="xmark.circle.fill" size={22} color={MUTED_GRAY} />
        </Pressable>
      </View> : null}
      {/* Stacked like the iOS file: the field owns the full width and grows upward, and the ✕ / ▲
          controls sit on their own row beneath it, so a wrapped title never runs behind them. */}
      {mentions.visible ? <View>
        {mentions.error ? <Pressable accessibilityRole="button" onPress={mentions.retry} style={{ minHeight: 48, justifyContent: 'center' }}>
          <Text style={{ color: COLORS[scheme].foreground }}>Could not load mentions. Retry</Text>
        </Pressable> : mentions.loading ? <ActivityIndicator /> : mentions.candidates.map((person) => (
          <Pressable key={person.handle} accessibilityRole="button" style={{ minHeight: 48, justifyContent: 'center' }} onPress={() => {
            rewrite(completeCommentMention(valueRef.current, person.handle)); fieldRef.current?.focus();
          }}><Text style={{ color: COLORS[scheme].foreground, fontSize: 16 }}>{`${person.name}${'kind' in person ? ' · assistant' : ''} · @${person.handle}`}</Text></Pressable>
        ))}
      </View> : null}
      <TextInput
        ref={fieldRef}
        value={value}
        editable={!submitting}
        // The transient bar is opened by a tap and wants the keyboard immediately; a chat
        // input is already there when you arrive, and Messages doesn't grab focus either.
        autoFocus={!persistent}
        placeholder={placeholder}
        placeholderTextColor={MUTED_GRAY}
        multiline
        // Enter inserts a newline; submit is ONLY the ▲ button.
        submitBehavior="newline"
        cursorColor={accent}
        selectionColor={accent}
        underlineColorAndroid="transparent"
        onChangeText={(t) => {
          valueRef.current = t;
          setValue(t);
          setHasText(t.trim().length > 0);
          onChangeTextRef.current?.(t);
          // Typing after dictating extends what you'd append to, not the pre-dictation text.
          if (!busyRef.current) baseRef.current = t;
        }}
        onBlur={() => {
          // Blur is "tapped away, abandon this", EXCEPT while a capture is live, where the field
          // losing focus is at least as likely to be the mic button or the audio session as it is
          // to be the user. Closing on it would dismiss the composer, and the transcript with it,
          // the instant you started talking. The ✕ is the deliberate way out mid-dictation.
          //
          // Android reaches this by fewer routes than iOS does: a `Pressable` is not focusable in
          // touch mode, so the ✕ and the mic do not blur the field, and the back key clearing the
          // IME does. Tapping the list behind the bar leaves it open rather than dismissing it.
          if (!mentionTaskId && !mentionLucid && !persistent && !busyRef.current && !pickerRef.current && !submittingRef.current) onClose?.();
        }}
        style={[styles.field, { color: COLORS[scheme].foreground }]}
      />
      {recognised ? (
        <QuickAddBar
          quickAdd={recognised}
          scheme={scheme}
          onComplete={(project) => rewrite(recognised.complete(valueRef.current, project))}
          onPickerChange={(open) => {
            pickerRef.current = open;
            if (!open) fieldRef.current?.focus();
          }}
        />
      ) : null}
      <View style={styles.controls}>
        {/* Nothing to close in chat mode. The way out of a dictation there is the stop button
            the mic turns into, which lands the transcript in the field. */}
        {persistent ? null : (
          <Pressable
            onPress={close}
            hitSlop={HIT_SLOP}
            android_ripple={ripple}
            accessibilityRole="button"
            accessibilityLabel="Discard">
            <SfIcon name="xmark.circle.fill" size={26} color={MUTED_GRAY} />
          </Pressable>
        )}
        <View style={styles.spacer} />
        {submitting ? <ActivityIndicator color={accent} /> : voice.stopping ? (
          // The capture is over and the engine is unwinding its native job. Say so, rather than
          // leaving a control that looks tappable but is inert for the ~1s it takes.
          <Text style={styles.transcribing}>Transcribing…</Text>
        ) : showMic ? (
          <Pressable
            onPress={voice.recording || voice.opening ? voice.toggle : startDictation}
            hitSlop={HIT_SLOP}
            android_ripple={ripple}
            accessibilityRole="button"
            accessibilityLabel={voice.recording ? 'Stop recording' : 'Dictate'}>
            <SfIcon
              name={voice.recording ? 'stop.circle.fill' : 'waveform'}
              size={28}
              // Dimmed while the mic is still opening: nothing said in that window is captured, so
              // it must not look like it's listening.
              color={voice.recording ? STOP_RED : voice.opening ? MUTED_GRAY : accent}
            />
          </Pressable>
        ) : (
          <Pressable
            onPress={submit}
            hitSlop={HIT_SLOP}
            android_ripple={ripple}
            accessibilityRole="button"
            accessibilityLabel="Send">
            {/* Muted when empty, which is only reachable with voice off or unavailable, where the
                row would otherwise have no trailing control at all. Muted, not disabled: an empty
                ▲ still runs `submit`, which on the transient bar is how it closes. */}
            <SfIcon name="arrow.up.circle.fill" size={28} color={hasText ? accent : MUTED_GRAY} />
          </Pressable>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  /** The iOS geometry, read outside-in off its modifier chain: the glass is inset 8 from each
   *  side and 6 from the bottom, and the content is inset 16 / 12 inside it. */
  bar: {
    marginHorizontal: 8,
    paddingHorizontal: 16,
    paddingVertical: 12,
    borderRadius: 22,
    gap: 10,
  },
  field: {
    minHeight: CONTROL_BOX,
    maxHeight: FIELD_MAX_HEIGHT,
    fontSize: 16,
    // Android's EditText carries its own padding from the platform style, which would sit the
    // text off-centre in the min-height box and widen the whole bar.
    padding: 0,
    textAlignVertical: 'center',
  },
  controls: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  spacer: { flex: 1 },
  transcribing: { fontSize: 13, color: MUTED_GRAY },
});
