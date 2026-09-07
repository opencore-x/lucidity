/**
 * The signed-out flow's Android palette and metrics, in one place.
 *
 * A neutral module with no twin of its own, because the pieces it holds are shared between twins
 * that cannot import each other: `AuthForm.android.tsx` draws the primary button and
 * `social-connections.android.tsx` draws the provider row directly above it, and those two have
 * to agree on a height to the pixel or the stack reads as two different button sets. iOS gets
 * that agreement for free by making both `controlSize('large')`; there is no shared control
 * vocabulary here, so it is stated once. Same pattern (and same reason) as
 * `components/native/deck/cardTokens.ts`.
 *
 * TypeScript is the other half of why it is a file rather than an export on the twin: `tsc`
 * resolves `@/components/native/AuthForm` to the iOS file, so an Android-only export on the twin
 * cannot be imported by name anywhere without failing the typecheck.
 *
 * Everything here is FIXED DARK, matching the two `Host colorScheme="dark"` calls the iOS
 * landing makes. The artwork behind this flow is a photograph on black and there is no
 * light-mode version of it; reading `useColorScheme` instead would only find the one case that
 * breaks it, which is signing out while the in-app light toggle is on.
 */
import { SURFACES } from '@/lib/androidTheme';

const DARK = SURFACES.dark;

/** Height of a primary or social control. iOS reaches roughly the same from
 *  `controlSize('large')`; here it is a number because nothing else supplies one. */
export const AUTH_CONTROL_HEIGHT = 52;

/** iOS reaches 48 as `padding({ vertical: 13 })` around a `minHeight: 22` field. Named here
 *  because on Android the input IS the box, so the height has to be stated rather than fall out
 *  of a padding chain. */
export const AUTH_FIELD_HEIGHT = 48;
export const AUTH_FIELD_RADIUS = 12;

export const AUTH_COLORS = {
  /** The page under the sheet, and the label colour on a filled (white) button. */
  background: DARK.background,
  foreground: DARK.foreground,
  /** Material `surfaceContainer` — the sheet itself. */
  sheet: DARK.card,
  /** Material `surfaceContainerHigh` — a field sitting on the sheet. One tonal step up, and it
   *  lands within two points of the iOS file's `#2C2C2E`, which is the same idea reached the
   *  other way round. */
  field: DARK.cardRaised,
  handle: DARK.outline,
  /** Interactive text and the caret. White, because the Android palette is seeded from black. */
  accent: DARK.accent,
  muted: '#8E8E93',
  /** A status colour, not an accent, so the greyscale seed has no opinion about it. Same
   *  reasoning as `TaskComposer.android.tsx`'s STOP_RED, and the hex the iOS file uses. */
  destructive: '#FF3B30',
} as const;

/** Ripple over a dark translucent surface, and over the white primary button. */
export const AUTH_RIPPLE = {
  onDark: 'rgba(255,255,255,0.10)',
  onLight: 'rgba(0,0,0,0.14)',
} as const;
