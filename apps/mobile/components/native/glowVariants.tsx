import * as React from 'react';
import { View, StyleSheet } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withRepeat,
  withTiming,
  interpolate,
  cancelAnimation,
  Easing,
  useReducedMotion,
} from 'react-native-reanimated';
import { Svg, Defs, RadialGradient, Stop, Rect } from 'react-native-svg';

// ── Shared palette ─────────────────────────────────────────────────────────
// Cool spectrum anchored on the app accent (#0A84FF).
export const BLUE = '#0A84FF';
export const TEAL = '#2BC8C8';
const GREEN = '#34C77B';
const INDIGO = '#7A6BF0';
export const VIOLET = '#A759F2';
export type AuroraVariant = 'work' | 'archive' | 'create';
const AURORA_STYLES = {
  work: {
    colors: [GREEN, TEAL, INDIGO],
    sway: [0.04, 0.055, 0.048],
    durations: [5000, 6200, 5600],
    breathing: false,
  },
  archive: {
    colors: ['#FF6B57', '#E63A46', '#B51F3A'],
    sway: [0.025, 0.03, 0.025],
    durations: [3600, 4400, 4000],
    breathing: true,
  },
  create: {
    colors: ['#FFD66B', '#F5B83D', '#D99524'],
    sway: [0.035, 0.045, 0.04],
    durations: [4200, 5200, 4600],
    breathing: true,
  },
} as const;

// ── Shared building blocks ─────────────────────────────────────────────────

/** A big soft drift oscillation on two axes with mismatched periods. */
export function useDrift(dx: number, dy: number, tx: number, ty: number, reduced: boolean) {
  const x = useSharedValue(0);
  const y = useSharedValue(0);
  React.useEffect(() => {
    if (reduced) return;
    x.value = -dx;
    y.value = -dy;
    x.value = withRepeat(withTiming(dx, { duration: tx, easing: Easing.inOut(Easing.sin) }), -1, true);
    y.value = withRepeat(withTiming(dy, { duration: ty, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => {
      cancelAnimation(x);
      cancelAnimation(y);
    };
  }, [dx, dy, tx, ty, reduced, x, y]);
  return { x, y };
}

/** A 0→1 shared value that loops forever (for hue cycling / breathing). */
export function useLoop(durationMs: number, reduced: boolean, yoyo = false) {
  const v = useSharedValue(0);
  React.useEffect(() => {
    if (reduced) return;
    v.value = withRepeat(withTiming(1, { duration: durationMs, easing: Easing.linear }), -1, yoyo);
    return () => {
      cancelAnimation(v);
      v.value = 0;
    };
  }, [durationMs, reduced, yoyo, v]);
  return v;
}

/** Static soft radial disc drawn with SVG (fixed stops — never animated, so it
 *  can't hit the "no host instance" trap of animating <Stop>). */
export function SoftDisc({ size, color, id, coreOpacity = 0.5 }: { size: number; color: string; id: string; coreOpacity?: number }) {
  return (
    <Svg width={size} height={size}>
      <Defs>
        <RadialGradient id={id} cx="50%" cy="50%" r="50%">
          <Stop offset="0" stopColor={color} stopOpacity={coreOpacity} />
          <Stop offset="0.5" stopColor={color} stopOpacity={coreOpacity * 0.45} />
          <Stop offset="1" stopColor={color} stopOpacity={0} />
        </RadialGradient>
      </Defs>
      <Rect width={size} height={size} fill={`url(#${id})`} />
    </Svg>
  );
}

// ── Aurora: soft vertical columns swaying ──────────────────────────────────
function Curtain({
  w,
  h,
  color,
  cx,
  swayPx,
  swayMs,
  tiltDeg,
  id,
  reduced,
  breathing = false,
}: {
  w: number;
  h: number;
  color: string;
  cx: number;
  swayPx: number;
  swayMs: number;
  tiltDeg: number;
  id: string;
  reduced: boolean;
  breathing?: boolean;
}) {
  const s = useLoop(swayMs, reduced, true);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(s.value, [0, 1], [-swayPx, swayPx]) },
      { rotate: `${interpolate(s.value, [0, 1], [-tiltDeg, tiltDeg])}deg` },
      // Center at 10% with a 70% vertical radius: the gradient ends around 80%.
      { scaleY: ((h * 1.4) / w) * (breathing ? 0.94 + s.value * 0.06 : 1) },
      { scaleX: 0.55 },
    ],
    opacity: 0.6 + s.value * 0.4,
  }));
  const size = w;
  return (
    <Animated.View style={[{ position: 'absolute', left: cx - size / 2, top: h * 0.1 - size / 2, width: size, height: size }, style]}>
      <SoftDisc size={size} color={color} id={id} coreOpacity={0.5} />
    </Animated.View>
  );
}

/** Ambient light columns for coding, archiving and preparing worktrees. */
export function AuroraGlow({ scheme, variant = 'work' }: { scheme: 'dark' | 'light'; variant?: AuroraVariant }) {
  const [{ width: w, height: h }, setSize] = React.useState({ width: 0, height: 0 });
  const reduced = useReducedMotion();
  const a = scheme === 'dark' ? 1 : 0.7;
  const { colors, sway, durations, breathing } = AURORA_STYLES[variant];
  return (
    <View
      pointerEvents="none"
      onLayout={({ nativeEvent: { layout } }) => setSize((size) =>
        size.width === layout.width && size.height === layout.height
          ? size : { width: layout.width, height: layout.height })}
      style={[StyleSheet.absoluteFill, { opacity: a }]}>
      {w > 0 && h > 0 ? <>
        <Curtain w={w * 1.1} h={h} color={colors[0]} cx={w * 0.22} swayPx={w * sway[0]} swayMs={durations[0]} tiltDeg={6} id={`au-${variant}-a`} reduced={reduced} breathing={breathing} />
        <Curtain w={w * 0.8} h={h} color={colors[1]} cx={w * 0.5} swayPx={w * sway[1]} swayMs={durations[1]} tiltDeg={8} id={`au-${variant}-b`} reduced={reduced} breathing={breathing} />
        <Curtain w={w * 1.1} h={h} color={colors[2]} cx={w * 0.78} swayPx={w * sway[2]} swayMs={durations[2]} tiltDeg={7} id={`au-${variant}-c`} reduced={reduced} breathing={breathing} />
      </> : null}
    </View>
  );
}
