import * as React from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
  type ReturnKeyTypeOptions,
  type TextInputProps,
} from 'react-native';
import { BottomSheetTextInput } from '@gorhom/bottom-sheet';
import type { ModifierConfig } from '@expo/ui/swift-ui/modifiers';
import { interpret } from '@/shims/swift-ui/modifiers';
import { FONTS } from '@/lib/fonts';
import {
  AUTH_COLORS,
  AUTH_CONTROL_HEIGHT,
  AUTH_FIELD_HEIGHT,
  AUTH_FIELD_RADIUS,
  AUTH_RIPPLE,
} from '@/components/native/authTokens';

/**
 * `textContentType` to the Android autofill hint.
 *
 * Not decoration: `textContentType` is an iOS-only prop in React Native, so on Android these
 * fields are invisible to the password manager unless `autoComplete` is set too, and a sign-in
 * form nobody's keychain can fill is a sign-in form people abandon.
 *
 * The values are Android's spellings, checked against `ReactTextInputManager`'s
 * `REACT_PROPS_AUTOFILL_HINTS_MAP`. The web/iOS names `current-password` and `new-password` are
 * both in React Native's TypeScript union but NOT in that map, so they typecheck, ship, and log
 * "Invalid autoComplete" at runtime with no hint set at all. `password` and `password-new` are
 * the pair Android actually knows.
 *
 * `oneTimeCode` is `email-otp` rather than `sms-otp`: both codes in this flow (verify address,
 * reset password) arrive by email.
 */
const AUTOFILL: Record<string, TextInputProps['autoComplete']> = {
  emailAddress: 'email',
  name: 'name',
  password: 'password',
  newPassword: 'password-new',
  oneTimeCode: 'email-otp',
};

/** SwiftUI submit labels to the Android IME action. `continue` has no Android counterpart, and
 *  "Go" is what the platform puts on a key that submits a form. */
const RETURN_KEY: Record<string, ReturnKeyTypeOptions> = {
  done: 'done',
  search: 'search',
  next: 'next',
  send: 'send',
  go: 'go',
  continue: 'go',
};

/**
 * Android twin of the shared auth-form body: a bold title, an optional subtitle, then whatever
 * the step needs.
 *
 * A plain column, the same way iOS is a plain `VStack` and for the same reason it is not a list.
 * Every step lives in one bottom sheet (`AuthSheet`) that sizes itself to its contents, so
 * anything with no intrinsic height measures as nothing inside it.
 */
export function AuthForm({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle?: string;
  children: React.ReactNode;
}) {
  return (
    <View style={styles.form}>
      <View style={styles.heading}>
        <Text style={styles.title}>{title}</Text>
        {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
      </View>
      {children}
    </View>
  );
}

/**
 * One rounded field.
 *
 * IT MUST BE A `BottomSheetTextInput`, and this is the trap in the whole screen. gorhom lifts the
 * sheet clear of the keyboard from its own `keyboardDidShow` listener, but `useAnimatedKeyboard`
 * drops the SHOWN event on the floor unless something has set `animatedKeyboardState.target`
 * first — and the only thing that ever sets it is `BottomSheetTextInput`'s focus handler. A plain
 * `TextInput` here takes the keyboard, gets covered by it, and the sheet never moves. Nothing
 * errors, and it reads as gorhom's keyboard handling being broken under edge-to-edge rather than
 * as the wrong component.
 *
 * The iOS file wraps a `TextField` in an `HStack` that carries the background. Here the input
 * carries it directly: on Android a `TextInput` inside a styled box has to negotiate its height
 * with that box (the EditText brings platform padding of its own), and one view that states its
 * own height cannot get that wrong.
 *
 * The cost of that is a constraint worth stating: this field can only be rendered inside a
 * bottom sheet. `BottomSheetTextInput` calls `useBottomSheetInternal()`, which throws outside
 * one. Every step lives in `AuthSheet`, and a caller anywhere else would need a plain
 * `TextInput` branch rather than a move of this file.
 *
 * `initialText` seeds local state once, matching `useNativeState`'s capture-on-first-render on
 * the iOS side. Every step is remounted when the sheet changes step, so the seed is re-read
 * exactly when the flow expects it to be.
 */
export function AuthTextField({
  placeholder,
  secure = false,
  initialText,
  onTextChange,
  modifiers = [],
}: {
  placeholder: string;
  secure?: boolean;
  /** Prefill, e.g. the address an invitation already told us. Read once, at mount. */
  initialText?: string;
  onTextChange: (text: string) => void;
  modifiers?: ModifierConfig[];
}) {
  const [text, setText] = React.useState(initialText ?? '');

  /**
   * The steps pass the same SwiftUI modifier arrays they pass on iOS, and every one of them is
   * behaviour rather than decoration: which keyboard, whether to capitalise, what the return key
   * says, what pressing it does. `interpret` is the shim's reading of those, borrowed rather than
   * re-implemented so a modifier cannot mean two things in one app.
   */
  const i = interpret(modifiers);
  const contentType = i.textContentType;

  const change = React.useCallback(
    (next: string) => {
      setText(next);
      onTextChange(next);
    },
    [onTextChange]
  );

  return (
    <BottomSheetTextInput
      value={text}
      onChangeText={change}
      placeholder={placeholder}
      placeholderTextColor={AUTH_COLORS.muted}
      secureTextEntry={secure}
      keyboardType={i.keyboardType as TextInputProps['keyboardType']}
      autoCapitalize={i.autocapitalize}
      autoCorrect={i.autocorrect}
      autoComplete={contentType ? AUTOFILL[contentType] : undefined}
      returnKeyType={i.submitLabel ? RETURN_KEY[i.submitLabel] : undefined}
      onSubmitEditing={i.onSubmit}
      // The caret and the selection handles, or Android draws them in the platform's own blue —
      // the only hue on a screen whose palette is seeded from black.
      cursorColor={AUTH_COLORS.accent}
      selectionColor={AUTH_COLORS.accent}
      // A bare EditText brings a platform underline along with its background drawable, which the
      // SwiftUI field has no equivalent of and which reads as a form control from another app
      // dropped into this one.
      underlineColorAndroid="transparent"
      style={styles.field}
    />
  );
}

/**
 * Full-width primary action, one per step.
 *
 * A Material filled button in place of the iOS prominent glass: the accent is white on this
 * fixed-dark screen, so the label is the page's own near-black. `busy` covers the request in
 * flight, and unlike iOS it also spins — every one of these steps is a network round trip to
 * Clerk, and a label that changes to "Signing in…" and then sits perfectly still for two seconds
 * is exactly what makes people press the button again.
 */
export function PrimaryButton({
  label,
  busyLabel,
  busy = false,
  disabled: isDisabled = false,
  onPress,
}: {
  label: string;
  busyLabel?: string;
  busy?: boolean;
  disabled?: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={busy || isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: busy || isDisabled, busy }}
      // Masked to the capsule rather than borderless: an unbounded ripple on a pill spills into a
      // square, which is the tell that a control was ported without being looked at.
      android_ripple={{ color: AUTH_RIPPLE.onLight }}
      style={[styles.primary, (busy || isDisabled) && styles.primaryBusy]}>
      {busy ? <ActivityIndicator size="small" color={AUTH_COLORS.background} /> : null}
      <Text style={styles.primaryLabel}>{busy ? (busyLabel ?? label) : label}</Text>
    </Pressable>
  );
}

/** A quiet, centered text button: "Forgot your password?", "Resend", "Sign in". */
export function AuthLink({
  label,
  onPress,
  muted = false,
  disabled: isDisabled = false,
}: {
  label: string;
  onPress: () => void;
  muted?: boolean;
  disabled?: boolean;
}) {
  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled: isDisabled }}
      android_ripple={{ color: AUTH_RIPPLE.onDark }}
      style={styles.link}>
      {/* Named on both branches. An undefined `color` on a React Native `<Text>` is flat black,
          not the adaptive label colour, so the non-muted branch would vanish on this screen. */}
      <Text style={[styles.linkLabel, { color: muted ? AUTH_COLORS.muted : AUTH_COLORS.accent }]}>
        {label}
      </Text>
    </Pressable>
  );
}

/** A red error row; renders nothing when there's no message. */
export function AuthError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <Text accessibilityRole="alert" style={styles.error}>
      {message}
    </Text>
  );
}

const styles = StyleSheet.create({
  form: { width: '100%', gap: 16 },
  heading: { gap: 4 },
  title: { color: AUTH_COLORS.foreground, fontFamily: FONTS.bold, fontSize: 26 },
  subtitle: {
    color: AUTH_COLORS.muted,
    fontFamily: FONTS.regular,
    fontSize: 15,
    lineHeight: 20,
  },
  field: {
    height: AUTH_FIELD_HEIGHT,
    paddingHorizontal: 14,
    // Android's EditText carries padding from the platform style, which would fight the fixed
    // height and sit the text off its centre.
    paddingVertical: 0,
    borderRadius: AUTH_FIELD_RADIUS,
    backgroundColor: AUTH_COLORS.field,
    color: AUTH_COLORS.foreground,
    // No `fontFamily`: iOS leaves these fields on the system face too (there is no `font`
    // modifier on the SwiftUI `TextField`), and a custom family on a `secureTextEntry` field is
    // where Android silently falls back to the default one anyway.
    fontSize: 17,
  },
  primary: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 10,
    height: AUTH_CONTROL_HEIGHT,
    borderRadius: AUTH_CONTROL_HEIGHT / 2,
    backgroundColor: AUTH_COLORS.accent,
    overflow: 'hidden',
  },
  primaryBusy: { opacity: 0.7 },
  primaryLabel: {
    color: AUTH_COLORS.background,
    fontFamily: FONTS.semibold,
    fontSize: 16,
  },
  link: {
    alignItems: 'center',
    justifyContent: 'center',
    // Material's minimum touch target, which a 14pt label on its own is nowhere near.
    minHeight: 48,
    borderRadius: 12,
    overflow: 'hidden',
  },
  linkLabel: { fontFamily: FONTS.medium, fontSize: 14 },
  error: {
    color: AUTH_COLORS.destructive,
    fontFamily: FONTS.regular,
    fontSize: 13,
    lineHeight: 18,
  },
});
