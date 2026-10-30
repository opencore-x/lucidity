import type { ViewStyle } from 'react-native';

/**
 * The six shipped states — each a hand-tuned animation:
 * - `working`   — particles on tilted orbits
 * - `searching` — a scan meridian sweeps a dotted globe
 * - `solving`   — bands scramble in quarter turns, then click back
 * - `listening` — a waveform rolls through latitude rings
 * - `composing` — an undulating multi-band sash
 * - `shaping`   — a dotted outline morphs circle → triangle → square
 */
export type OrbState = 'working' | 'searching' | 'solving' | 'listening' | 'composing' | 'shaping';

/**
 * Tuned size preset in logical points. Upstream ships two, 64 (chat-avatar
 * scale) and 20 (inline-text scale). 112 is our addition for a sheet or an
 * empty state. 160 shares the 112 tuning on a larger canvas. Each tuning
 * carries its own dot count, dot size and speed.
 */
export type OrbSize = 160 | 112 | 64 | 20;

/**
 * `auto` follows the OS color scheme (`useColorScheme`); `dark`/`light`
 * pin the palette. Dark paints light ink (for dark backgrounds), light
 * paints dark ink. Lucid's chat is dark, so `dark` is the usual choice.
 */
export type OrbTheme = 'auto' | 'dark' | 'light';

export interface ThinkingOrbProps {
  /** Which animation to show. @default 'working' */
  state?: OrbState;
  /** Tuned size preset: 160, 112, 64 or 20 pt. @default 64 */
  size?: OrbSize;
  /** Theme mode; `auto` follows the OS color scheme. @default 'auto' */
  theme?: OrbTheme;
  /** Speed multiplier on top of the preset's baked speed. @default 1 */
  speed?: number;
  /** Freeze on a representative static frame. @default false */
  paused?: boolean;
  style?: ViewStyle;
}
