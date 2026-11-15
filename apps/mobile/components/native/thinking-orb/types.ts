import type { ViewStyle } from 'react-native';
import type { OrbState, OrbSize, OrbTheme } from '@lucidity/shared/thinking-orb';
export type { OrbState, OrbSize, OrbTheme } from '@lucidity/shared/thinking-orb';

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
