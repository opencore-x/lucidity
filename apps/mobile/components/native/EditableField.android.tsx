import * as React from 'react';
import { StyleSheet, TextInput, type TextStyle } from 'react-native';
import type { TextField } from '@expo/ui/swift-ui';
import { interpret, type ModifierConfig } from '@/shims/swift-ui/modifiers';
import { ANDROID_ACCENT } from '@/lib/androidTheme';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

/**
 * Android twin of the always-editable inline field.
 *
 * A controlled `TextInput` with plain `useState`, because the iOS file's `useNativeState` has no
 * Android half. On iOS that returns a SharedObject the native field observes directly, so
 * keystrokes never re-render the tree; here every keystroke is a render of this component, which
 * is fine for a one-line field and is the only thing available.
 *
 * The commit contract is copied exactly rather than improved on, because six screens are written
 * against it: the latest text is held locally, committed on BLUR and only if it changed, and an
 * emptied field reverts to `value` unless `allowEmpty`. `value` seeds the state once and is never
 * synced afterwards, matching `useNativeState`'s capture-on-first-render. Call sites reset the
 * field by remounting it with a `key` (per entity id, or per committed value), which is what
 * keeps a server-side normalisation from landing in the middle of someone's typing.
 *
 * What this fixes rather than reproduces: the fallback shim's `TextField` accepts none of
 * `onFocusChange`, `ref` or `axis`, so on Android today an `EditableField` takes typing and never
 * commits any of it, multiline fields render as one line, and `onFocusEnter`'s "Done" affordance
 * never appears. Every one of those is a caller behaviour, not decoration.
 */
export function EditableField({
  value,
  onCommit,
  allowEmpty = false,
  multiline = false,
  placeholder,
  autoFocus = false,
  onFocusEnter,
  onFocusLeave,
  modifiers: extraModifiers = [],
}: {
  value: string;
  onCommit: (text: string) => void;
  allowEmpty?: boolean;
  multiline?: boolean;
  placeholder?: string;
  // Focus on mount, used when the field is revealed by a tap (e.g. tap-to-edit).
  autoFocus?: boolean;
  // Lets the parent show a "Done" affordance while editing; `blur` dismisses + commits.
  onFocusEnter?: (blur: () => void) => void;
  onFocusLeave?: () => void;
  modifiers?: React.ComponentProps<typeof TextField>['modifiers'];
}) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const ref = React.useRef<TextInput>(null);
  const [text, setText] = React.useState(value);

  /**
   * Callers style this field with real SwiftUI modifiers, and they carry meaning worth keeping:
   * the sheet titles are 22 semibold, a task description is monospaced, the request quantity is
   * a 90pt box, a project key is right-aligned and muted. `interpret` is the shim's reading of
   * what a modifier means in React Native, borrowed rather than re-implemented so a modifier
   * cannot mean two things in one app.
   *
   * One limit: the shim resolves `frame({ maxWidth: Infinity })` against the enclosing stack's
   * axis, and that context is internal to the shim, so it is read here against the default
   * column. No call site passes an infinite frame today. If one starts, it will stretch the
   * field's height instead of its width, which is the same bug that made the sign-in fields
   * 131px wide.
   */
  const i = interpret(extraModifiers as unknown as ModifierConfig[]);
  const rounded = i.textFieldStyle === 'roundedBorder';

  return (
    <TextInput
      ref={ref}
      value={text}
      onChangeText={setText}
      onFocus={() => onFocusEnter?.(() => ref.current?.blur())}
      onBlur={() => {
        const trimmed = text.trim();
        if (!allowEmpty && !trimmed) setText(value);
        else if (trimmed !== value.trim()) onCommit(trimmed);
        onFocusLeave?.();
      }}
      placeholder={placeholder}
      placeholderTextColor={colors.mutedForeground}
      multiline={multiline}
      autoFocus={autoFocus}
      editable={!i.disabled}
      keyboardType={i.keyboardType as never}
      textContentType={i.textContentType as never}
      autoCapitalize={i.autocapitalize}
      autoCorrect={i.autocorrect}
      onSubmitEditing={i.onSubmit}
      returnKeyType={
        i.submitLabel === 'done' ? 'done' : i.submitLabel === 'search' ? 'search' : undefined
      }
      // The caret and selection, or Android draws them in the platform's own blue. That would be
      // the only hue on a screen whose palette is seeded from black.
      selectionColor={ANDROID_ACCENT[colorScheme]}
      // A bare Android EditText brings a platform underline along with its background drawable,
      // which the iOS field has no equivalent of and which reads as a form control sitting inside
      // a list row. `roundedBorder` is the one style that asks for chrome, and it draws its own.
      underlineColorAndroid="transparent"
      style={[
        styles.base,
        // Multiline centres its text vertically on Android, so a description field starts its
        // first line halfway down the box it just grew.
        multiline && styles.multiline,
        rounded && [
          styles.rounded,
          { backgroundColor: colors.card, borderColor: colors.border },
        ],
        // Text style first so a caller's `padding` or `frame` still wins the box.
        i.text,
        i.view as TextStyle,
      ]}
    />
  );
}

const styles = StyleSheet.create({
  base: {
    fontSize: 17,
    // Deliberately smaller than the shim's 10. A `Section` row already pads 12 top and bottom,
    // and stacking the two made a plain field a 66pt row against the iOS 44.
    paddingVertical: 4,
    paddingHorizontal: 0,
    // An empty field with no placeholder is otherwise a zero-height row nobody can hit.
    minHeight: 32,
  },
  multiline: { textAlignVertical: 'top' },
  rounded: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: StyleSheet.hairlineWidth,
  },
});
