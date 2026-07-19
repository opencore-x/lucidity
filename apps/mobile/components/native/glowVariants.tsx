import * as React from 'react';
import { View, StyleSheet, useWindowDimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useDerivedValue,
  withRepeat,
  withTiming,
  interpolate,
  interpolateColor,
  cancelAnimation,
  Easing,
  useReducedMotion,
  type SharedValue,
  type DerivedValue,
} from 'react-native-reanimated';
import { Svg, Defs, RadialGradient, Stop, Rect } from 'react-native-svg';

// Background the top-band styles fade into — must match THEME background.
const BG = { dark: '#0A0A0A', light: '#FFFFFF' } as const;

// ── Shared palette ─────────────────────────────────────────────────────────
// Cool spectrum anchored on the app accent (#0A84FF); last === first so a linear
// 0→1 hue loop wraps seamlessly.
const COOL = ['#0A84FF', '#2BC8C8', '#34C77B', '#7A6BF0', '#A759F2', '#0A84FF'];
const COOL_STOPS = COOL.map((_, i) => i / (COOL.length - 1));
export const BLUE = '#0A84FF';
export const TEAL = '#2BC8C8';
const GREEN = '#34C77B';
const INDIGO = '#7A6BF0';
export const VIOLET = '#A759F2';

function rotate(cycle: string[], phase: number): string[] {
  const stops = cycle.slice(0, -1);
  const r = [...stops.slice(phase), ...stops.slice(0, phase)];
  return [...r, r[0]!];
}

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

// Concentric-ring falloff (the shipped technique): full-size faint → small bright.
const RINGS = [
  { s: 1.0, o: 0.07 },
  { s: 0.8, o: 0.09 },
  { s: 0.62, o: 0.12 },
  { s: 0.46, o: 0.15 },
  { s: 0.32, o: 0.19 },
  { s: 0.2, o: 0.24 },
];

function Ring({ diameter, opacity, color }: { diameter: number; opacity: number; color: DerivedValue<string> }) {
  const style = useAnimatedStyle(() => ({ backgroundColor: color.value }));
  return (
    <Animated.View
      style={[{ position: 'absolute', width: diameter, height: diameter, borderRadius: diameter / 2, opacity }, style]}
    />
  );
}

/** A concentric-ring blob with an animated colour, centred in its own box. */
function RingBlob({
  size,
  hue,
  phase,
  alphaScale,
}: {
  size: number;
  hue: SharedValue<number>;
  phase: number;
  alphaScale: number;
}) {
  const palette = rotate(COOL, phase);
  const color = useDerivedColor(hue, palette);
  return (
    <View style={{ position: 'absolute', width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
      {RINGS.map((r, i) => (
        <Ring key={i} diameter={size * r.s} opacity={r.o * alphaScale} color={color} />
      ))}
    </View>
  );
}

// One interpolation shared across a blob's rings (cheaper than interpolating per ring).
function useDerivedColor(hue: SharedValue<number>, palette: string[]): DerivedValue<string> {
  const stops = palette.map((_, i) => i / (palette.length - 1));
  return useDerivedValue(() => interpolateColor(hue.value, stops, palette));
}

// ── Variant 1: Concentric Rings (shipped) ──────────────────────────────────
// A drifting concentric-ring blob with an animated colour.
function DriftRingBlob({
  size,
  left,
  top,
  hue,
  phase,
  alphaScale,
  dx,
  dy,
  tx,
  ty,
  reduced,
}: {
  size: number;
  left: number;
  top: number;
  hue: SharedValue<number>;
  phase: number;
  alphaScale: number;
  dx: number;
  dy: number;
  tx: number;
  ty: number;
  reduced: boolean;
}) {
  const { x, y } = useDrift(dx, dy, tx, ty, reduced);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  return (
    <Animated.View style={[{ position: 'absolute', left, top, width: size, height: size }, move]}>
      <RingBlob size={size} hue={hue} phase={phase} alphaScale={alphaScale} />
    </Animated.View>
  );
}

function VariantRings({ scheme }: { scheme: 'dark' | 'light' }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const hue = useLoop(14000, reduced);
  const a = scheme === 'dark' ? 1 : 0.7;
  const band = Math.round(h * 0.42) + 100;
  const FADE_H = 150;
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: band, overflow: 'hidden' }}>
      <DriftRingBlob size={w * 1.8} left={-w * 0.6} top={-w * 0.85} hue={hue} phase={0} alphaScale={a} dx={w * 0.16} dy={34} tx={7000} ty={11000} reduced={reduced} />
      <DriftRingBlob size={w * 1.7} left={-w * 0.1} top={-w * 0.75} hue={hue} phase={1} alphaScale={a} dx={-w * 0.18} dy={30} tx={9000} ty={8000} reduced={reduced} />
      <DriftRingBlob size={w * 2.1} left={-w * 0.6} top={-w * 0.75} hue={hue} phase={3} alphaScale={a * 0.8} dx={w * 0.14} dy={44} tx={8000} ty={13000} reduced={reduced} />
      <View
        pointerEvents="none"
        style={{
          position: 'absolute',
          left: 0,
          right: 0,
          bottom: 0,
          height: FADE_H,
          experimental_backgroundImage: `linear-gradient(to bottom, ${BG[scheme]}00, ${BG[scheme]})`,
        }}
      />
    </View>
  );
}

// ── Variant 2: Soft Radial (smooth SVG blobs drifting) ─────────────────────
function DriftDisc({
  size,
  color,
  cx,
  cy,
  dx,
  dy,
  tx,
  ty,
  breatheMs,
  id,
  reduced,
}: {
  size: number;
  color: string;
  cx: number;
  cy: number;
  dx: number;
  dy: number;
  tx: number;
  ty: number;
  breatheMs: number;
  id: string;
  reduced: boolean;
}) {
  const { x, y } = useDrift(dx, dy, tx, ty, reduced);
  const b = useLoop(breatheMs, reduced, true);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: x.value },
      { translateY: y.value },
      { scale: 0.9 + b.value * 0.2 },
    ],
    opacity: 0.75 + b.value * 0.25,
  }));
  return (
    <Animated.View style={[{ position: 'absolute', left: cx - size / 2, top: cy - size / 2, width: size, height: size }, style]}>
      <SoftDisc size={size} color={color} id={id} coreOpacity={0.55} />
    </Animated.View>
  );
}

function VariantSoftRadial({ scheme }: { scheme: 'dark' | 'light' }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const a = scheme === 'dark' ? 1 : 0.7;
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      <View style={[StyleSheet.absoluteFill, { opacity: a }]}>
        <DriftDisc size={w * 1.3} color={BLUE} cx={w * 0.3} cy={h * 0.28} dx={40} dy={30} tx={7000} ty={9000} breatheMs={6000} id="sr-a" reduced={reduced} />
        <DriftDisc size={w * 1.1} color={TEAL} cx={w * 0.78} cy={h * 0.42} dx={50} dy={26} tx={8000} ty={6500} breatheMs={5200} id="sr-b" reduced={reduced} />
        <DriftDisc size={w * 1.5} color={VIOLET} cx={w * 0.4} cy={h * 0.72} dx={34} dy={44} tx={9500} ty={11000} breatheMs={7000} id="sr-c" reduced={reduced} />
      </View>
    </View>
  );
}

// ── Variant 3: Aurora (soft vertical columns swaying) ──────────────────────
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
}) {
  const s = useLoop(swayMs, reduced, true);
  const style = useAnimatedStyle(() => ({
    transform: [
      { translateX: interpolate(s.value, [0, 1], [-swayPx, swayPx]) },
      { rotate: `${interpolate(s.value, [0, 1], [-tiltDeg, tiltDeg])}deg` },
      { scaleY: 2.6 },
      { scaleX: 0.55 },
    ],
    opacity: 0.6 + s.value * 0.4,
  }));
  const size = w;
  return (
    <Animated.View style={[{ position: 'absolute', left: cx - size / 2, top: -h * 0.15, width: size, height: size }, style]}>
      <SoftDisc size={size} color={color} id={id} coreOpacity={0.5} />
    </Animated.View>
  );
}

function VariantAurora({ scheme }: { scheme: 'dark' | 'light' }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const a = scheme === 'dark' ? 1 : 0.7;
  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { opacity: a }]}>
      <Curtain w={w * 0.9} h={h} color={GREEN} cx={w * 0.22} swayPx={40} swayMs={5000} tiltDeg={6} id="au-a" reduced={reduced} />
      <Curtain w={w * 0.8} h={h} color={TEAL} cx={w * 0.5} swayPx={55} swayMs={6200} tiltDeg={8} id="au-b" reduced={reduced} />
      <Curtain w={w * 1.0} h={h} color={INDIGO} cx={w * 0.78} swayPx={48} swayMs={5600} tiltDeg={7} id="au-c" reduced={reduced} />
    </View>
  );
}

// ── Variant 4: Breathing Pulse (single centred glow, colour morphing) ──────
function VariantPulse({ scheme }: { scheme: 'dark' | 'light' }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const breathe = useLoop(4200, reduced, true);
  const morph = useLoop(9000, reduced, true);
  const a = scheme === 'dark' ? 1 : 0.7;
  const size = Math.min(w, h) * 1.6;

  const container = useAnimatedStyle(() => ({
    transform: [{ scale: 0.82 + breathe.value * 0.28 }],
  }));
  const layerBlue = useAnimatedStyle(() => ({ opacity: (0.6 + breathe.value * 0.4) * (1 - morph.value) }));
  const layerViolet = useAnimatedStyle(() => ({ opacity: (0.6 + breathe.value * 0.4) * morph.value }));

  return (
    <View pointerEvents="none" style={[StyleSheet.absoluteFill, { alignItems: 'center', justifyContent: 'center', opacity: a }]}>
      <Animated.View style={[{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }, container]}>
        <Animated.View style={[StyleSheet.absoluteFill, layerBlue]}>
          <SoftDisc size={size} color={BLUE} id="pulse-blue" coreOpacity={0.6} />
        </Animated.View>
        <Animated.View style={[StyleSheet.absoluteFill, layerViolet]}>
          <SoftDisc size={size} color={VIOLET} id="pulse-violet" coreOpacity={0.6} />
        </Animated.View>
      </Animated.View>
    </View>
  );
}

// ── Variant 5: Mesh (four corner blobs, full-screen, hues rotating) ────────
function VariantMesh({ scheme }: { scheme: 'dark' | 'light' }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const hue = useLoop(15000, reduced);
  const a = (scheme === 'dark' ? 0.9 : 0.6);
  const size = Math.max(w, h) * 1.1;
  const corners = [
    { cx: 0, cy: 0, phase: 0 },
    { cx: w, cy: 0, phase: 1 },
    { cx: 0, cy: h, phase: 3 },
    { cx: w, cy: h, phase: 4 },
  ];
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {corners.map((c, i) => (
        <MeshCorner key={i} size={size} cx={c.cx} cy={c.cy} hue={hue} phase={c.phase} alphaScale={a} reduced={reduced} idx={i} />
      ))}
    </View>
  );
}

function MeshCorner({
  size,
  cx,
  cy,
  hue,
  phase,
  alphaScale,
  reduced,
  idx,
}: {
  size: number;
  cx: number;
  cy: number;
  hue: SharedValue<number>;
  phase: number;
  alphaScale: number;
  reduced: boolean;
  idx: number;
}) {
  const dirs = [
    { dx: 30, dy: 26 },
    { dx: -34, dy: 24 },
    { dx: 28, dy: -30 },
    { dx: -26, dy: -28 },
  ];
  const d = dirs[idx % 4]!;
  const { x, y } = useDrift(d.dx, d.dy, 9000 + idx * 700, 11000 - idx * 500, reduced);
  const move = useAnimatedStyle(() => ({ transform: [{ translateX: x.value }, { translateY: y.value }] }));
  return (
    <Animated.View style={[{ position: 'absolute', left: cx - size / 2, top: cy - size / 2, width: size, height: size, alignItems: 'center', justifyContent: 'center' }, move]}>
      <RingBlob size={size} hue={hue} phase={phase} alphaScale={alphaScale} />
    </Animated.View>
  );
}

// ── Registry ───────────────────────────────────────────────────────────────
export type GlowVariant = {
  key: string;
  name: string;
  description: string;
  /** Subtle enough to also show (dimmed) between messages, not just while thinking. */
  restCapable: boolean;
  Component: React.ComponentType<{ scheme: 'dark' | 'light' }>;
};

export const DEFAULT_GLOW_STYLE = 'soft';

/** The five real styles (Blur Blobs removed). The chat also honours a `'none'` key
 *  to disable the glow, and the gallery lists an Off entry for it. */
export const GLOW_VARIANTS: GlowVariant[] = [
  { key: 'soft', name: 'Soft Radial', description: 'Smooth gradient blobs drifting & breathing', restCapable: true, Component: VariantSoftRadial },
  { key: 'pulse', name: 'Breathing Pulse', description: 'One centred glow, breathing & colour-morphing', restCapable: true, Component: VariantPulse },
  { key: 'rings', name: 'Concentric Rings', description: 'The original look — radial rings in a top band', restCapable: false, Component: VariantRings },
  { key: 'aurora', name: 'Aurora', description: 'Soft vertical light columns swaying', restCapable: false, Component: VariantAurora },
  { key: 'mesh', name: 'Mesh Wash', description: 'Four corner blobs, full-screen, hues rotating', restCapable: false, Component: VariantMesh },
];

/** Registry lookup with graceful fallback for unknown / legacy keys. */
export function findGlowVariant(key: string): GlowVariant | undefined {
  return GLOW_VARIANTS.find((v) => v.key === key);
}
