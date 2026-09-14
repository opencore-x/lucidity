import * as React from 'react';
import {
  HStack,
  VStack,
  Button,
  TextField,
  SecureField,
  Text as UIText,
  useNativeState,
} from '@expo/ui/swift-ui';
import type { ModifierConfig } from '@expo/ui/swift-ui/modifiers';
import {
  frame,
  foregroundStyle,
  font,
  padding,
  background,
  shapes,
  buttonStyle,
  controlSize,
  textFieldStyle,
  disabled,
} from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useNativeTextChange } from '@/hooks/useNativeTextChange';

const MUTED_GRAY = '#8E8E93';
const DESTRUCTIVE_RED = '#FF3B30';
/** A step lighter than the sheet's own material, or the fields disappear into it. */
const FIELD_BG = { light: '#EFEFF4', dark: '#2C2C2E' } as const;
const FIELD_RADIUS = 12;
/** Keeps an empty field the same height as one with text in it. */
const FIELD_MIN_HEIGHT = 22;

/**
 * Shared body for the auth forms, all of which now live in the one bottom sheet
 * (`AuthSheet`) rather than on five separate routes: a bold title, an optional
 * subtitle, then whatever the step needs.
 *
 * Renders plain stacks rather than a `List`, which is what the old full-screen
 * `AuthScreen` shell used. A List has no intrinsic height, so inside a sheet asked
 * to size itself to its contents it measures as nothing.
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
    <VStack spacing={16} alignment="leading" modifiers={[frame({ maxWidth: Infinity })]}>
      <VStack
        spacing={4}
        alignment="leading"
        modifiers={[frame({ maxWidth: Infinity, alignment: 'leading' })]}>
        <UIText modifiers={[font({ size: 26, weight: 'bold' })]}>{title}</UIText>
        {subtitle ? (
          <UIText modifiers={[foregroundStyle(MUTED_GRAY), font({ size: 15 })]}>{subtitle}</UIText>
        ) : null}
      </VStack>
      {children}
    </VStack>
  );
}

/**
 * One rounded field. Separate boxes rather than a grouped List section: the sheet has
 * no List to group them in, and stacked capsules are the shape every other sign-in
 * sheet on the phone uses.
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
  const { colorScheme } = useColorScheme();
  const scheme = colorScheme === 'dark' ? 'dark' : 'light';
  // The field owns its native state so `initialText` has somewhere to land — a field
  // with no `text` prop manages its own and there is no way to seed it.
  const text = useNativeState(initialText ?? '');
  useNativeTextChange(text, onTextChange);
  const inner = [frame({ maxWidth: Infinity, minHeight: FIELD_MIN_HEIGHT }), ...modifiers];

  return (
    <HStack
      modifiers={[
        frame({ maxWidth: Infinity }),
        padding({ horizontal: 14, vertical: 13 }),
        background(FIELD_BG[scheme], shapes.roundedRectangle({ cornerRadius: FIELD_RADIUS })),
      ]}>
      {secure ? (
        <SecureField text={text} placeholder={placeholder} modifiers={inner} />
      ) : (
        <TextField
          text={text}
          placeholder={placeholder}
          modifiers={[textFieldStyle('plain'), ...inner]}
        />
      )}
    </HStack>
  );
}

/**
 * Full-width prominent glass button (the primary action on each auth step).
 *
 * `busy` covers the request in flight. Every one of these steps is a network round trip
 * to Clerk, and without it the button silently does nothing for a second or two, which
 * is what makes people press it twice.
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
    <Button
      onPress={onPress}
      modifiers={[
        frame({ maxWidth: Infinity }),
        buttonStyle('glassProminent'),
        controlSize('large'),
        disabled(busy || isDisabled),
      ]}>
      {/* frame on the label (not the button) so the prominent button fills the width */}
      <UIText modifiers={[frame({ maxWidth: Infinity }), font({ weight: 'semibold' })]}>
        {busy ? (busyLabel ?? label) : label}
      </UIText>
    </Button>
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
    <Button
      onPress={onPress}
      modifiers={[buttonStyle('borderless'), frame({ maxWidth: Infinity }), disabled(isDisabled)]}>
      <UIText modifiers={[font({ size: 14 }), ...(muted ? [foregroundStyle(MUTED_GRAY)] : [])]}>
        {label}
      </UIText>
    </Button>
  );
}

/** A red error row; renders nothing when there's no message. */
export function AuthError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <UIText modifiers={[foregroundStyle(DESTRUCTIVE_RED), font({ size: 13 })]}>{message}</UIText>
  );
}
