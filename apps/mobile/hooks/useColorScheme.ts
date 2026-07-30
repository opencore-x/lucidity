import * as React from 'react';
import { Appearance } from 'react-native';

import { COLORS } from '@/lib/theme';

export type ColorScheme = 'light' | 'dark';

/**
 * Reliable color-scheme source, replacing NativeWind's `useColorScheme` (whose
 * 5.0-preview hook could report `light`/`undefined` on first render — the cause of
 * the dark-mode text washout in the note viewer, see task #192).
 *
 * The app is dark by default whatever the OS appearance is: the design is drawn for
 * dark, and the system setting is deliberately not a signal we follow. The in-app
 * toggle (components/user-menu.tsx) can still switch to light, in memory only, so a
 * cold start comes back dark.
 *
 * `Appearance.setColorScheme` is called alongside every change — including once at
 * module load — so UIKit and React Native's own `useColorScheme` (which components
 * outside this hook read, e.g. ThinkingOrb) stay in lockstep with the chosen scheme
 * rather than drifting back to the OS. `userInterfaceStyle: 'dark'` in app.config.ts
 * is the native half of the same decision, covering the frames before JS is up.
 */
export const DEFAULT_COLOR_SCHEME: ColorScheme = 'dark';

let current: ColorScheme = DEFAULT_COLOR_SCHEME;
const listeners = new Set<() => void>();

Appearance.setColorScheme(DEFAULT_COLOR_SCHEME);

function emit() {
  listeners.forEach((l) => l());
}

function getSnapshot(): ColorScheme {
  return current;
}

function subscribe(onChange: () => void) {
  listeners.add(onChange);
  return () => {
    listeners.delete(onChange);
  };
}

/** Set the theme and keep the native UIKit appearance in lockstep. */
export function setColorScheme(scheme: ColorScheme) {
  if (scheme === current) return;
  current = scheme;
  Appearance.setColorScheme(scheme);
  emit();
}

/**
 * Same shape NativeWind exposed (`{ colorScheme, setColorScheme }`) so call sites
 * needed no signature change — but `colorScheme` is always `'light' | 'dark'`.
 */
export function useColorScheme() {
  const colorScheme = React.useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
  return { colorScheme, setColorScheme };
}

/** Theme colors (hex) for the active scheme. */
export function useThemeColors() {
  const { colorScheme } = useColorScheme();
  return COLORS[colorScheme];
}
