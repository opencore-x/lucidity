import * as React from 'react';
import { StyleSheet } from 'react-native';
import Svg, { Defs, RadialGradient, Rect, Stop } from 'react-native-svg';

/**
 * Which way the landing's glow is tinted. The mark is monochrome glass, so this is
 * the only colour on the screen and the whole thing swings on it.
 */
export type AuroraPalette = 'violet' | 'cyan' | 'ember';

/**
 * `core` is the saturated centre of the bloom, `mid` the darker body it falls off
 * through on its way to black. Both are opaque hexes; the alpha lives in the stops,
 * because react-native-svg wants `stopOpacity` separate from `stopColor`.
 */
const PALETTES: Record<AuroraPalette, { core: string; mid: string }> = {
  violet: { core: '#8B5CF6', mid: '#4C1D95' },
  cyan: { core: '#22D3EE', mid: '#0E4F63' },
  ember: { core: '#FB7185', mid: '#7F1D1D' },
};

/**
 * The landing's backdrop: a soft bloom high on the screen behind the mark, and a
 * second wider wash rising off the bottom behind the buttons, both falling to black.
 *
 * Two radials rather than a linear gradient because the shape is the point — the
 * references this is drawn from (Flighty's paywall, pageformance) all bloom from a
 * centre and fall off in every direction, which a linear ramp cannot do.
 *
 * SVG rather than expo-linear-gradient for the same reason: that package is linear
 * only, and Skia would mean an RNHostView, which is a heavier thing to put behind
 * every other view on the screen.
 */
export function AuroraBackdrop({ palette }: { palette: AuroraPalette }) {
  const { core, mid } = PALETTES[palette];
  return (
    <Svg style={StyleSheet.absoluteFill} pointerEvents="none">
      <Defs>
        <RadialGradient id="aurora-core" cx="50%" cy="34%" rx="72%" ry="44%">
          <Stop offset="0" stopColor={core} stopOpacity={0.5} />
          <Stop offset="0.5" stopColor={mid} stopOpacity={0.26} />
          <Stop offset="1" stopColor="#000000" stopOpacity={0} />
        </RadialGradient>
        <RadialGradient id="aurora-wash" cx="50%" cy="98%" rx="95%" ry="40%">
          <Stop offset="0" stopColor={mid} stopOpacity={0.4} />
          <Stop offset="1" stopColor="#000000" stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#aurora-core)" />
      <Rect x="0" y="0" width="100%" height="100%" fill="url(#aurora-wash)" />
    </Svg>
  );
}
