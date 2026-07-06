import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  withRepeat,
  interpolateColor,
  cancelAnimation,
  Easing,
  runOnJS,
  useReducedMotion,
  ReduceMotion,
  type SharedValue,
} from 'react-native-reanimated';

// Cool-spectrum hue cycle anchored on the app accent (#0A84FF): blue → teal →
// green → indigo → violet → back to blue. The last value repeats the first so a
// linear 0→1 loop wraps with no jump; every neighbouring pair is close in hue so
// no blend muddies. Pastels for light mode — a watercolor wash over white.
const CYCLE_DARK = ['#0A84FF', '#2BC8C8', '#34C77B', '#7A6BF0', '#A759F2', '#0A84FF'];
const CYCLE_LIGHT = ['#5EA8FF', '#58D6C9', '#7BDCA4', '#9AA5F5', '#C79BF2', '#5EA8FF'];
const LIGHT_ALPHA_SCALE = 0.7;

// Must match THEME background (hsl(0 0% 3.9%) ≈ #0A0A0A / white) so the bottom
// fade lands on exactly the screen colour — any mismatch reads as a faint seam.
const BG = { dark: '#0A0A0A', light: '#FFFFFF' } as const;

// Shown ONLY while Lucid is thinking/streaming: fades in on a turn, fades out and
// unmounts when it settles — no idle animation, nothing drawn at rest.
const LIFT_IN_MS = 650;
const LIFT_OUT_MS = 1100;
const HUE_MS = 14000; // gentle full walk of the cool cycle
const FADE_H = 150; // bottom gradient that melts the band into the background

// Each blob is a stack of concentric circles from full size (faint) to a small
// bright core. Overlapping translucent fills build a smooth radial falloff, so
// the edge dissolves to nothing — no visible outline, no blur pass needed.
const RINGS = [
  { s: 1.0, o: 0.07 },
  { s: 0.8, o: 0.09 },
  { s: 0.62, o: 0.12 },
  { s: 0.46, o: 0.15 },
  { s: 0.32, o: 0.19 },
  { s: 0.2, o: 0.24 },
];

// Start each blob at a different point in the cycle so the field always shows
// 2–3 distinct hues at once instead of one screen-wide color.
function rotateCycle(cycle: string[], phase: number): string[] {
  const stops = cycle.slice(0, -1);
  const rotated = [...stops.slice(phase), ...stops.slice(0, phase)];
  return [...rotated, rotated[0]!];
}

type BlobSpec = {
  size: number; // diameter of the outer ring
  x: number;
  y: number; // resting top-left offset; large negatives push most of the blob above the top edge
  dx: number;
  dy: number; // sweep amplitude: oscillates −d…+d (negative = opposite phase)
  tx: number;
  ty: number; // sweep period per axis — mismatched so the wander never reads as a loop
  alpha: number; // overall opacity multiplier for this blob
  phase: number; // offset into the hue cycle
};

// Big soft circles centred near the top, mostly bleeding above the edge so the
// glow is strongest up high and fades down — like Gemini's. Motion is a slow
// side-to-side wash with a slower vertical breathe.
function blobSpecs(w: number): BlobSpec[] {
  return [
    { size: w * 1.8, x: -w * 0.6, y: -w * 0.85, dx: w * 0.16, dy: 34, tx: 7000, ty: 11000, alpha: 1.0, phase: 0 },
    { size: w * 1.7, x: -w * 0.1, y: -w * 0.75, dx: -w * 0.18, dy: 30, tx: 9000, ty: 8000, alpha: 1.0, phase: 1 },
    { size: w * 2.1, x: -w * 0.6, y: -w * 0.75, dx: w * 0.14, dy: 44, tx: 8000, ty: 13000, alpha: 0.8, phase: 3 },
  ];
}

// One concentric ring. Owns its own animated style (Reanimated attaches an
// updater per host view, so each ring needs its own hook rather than a shared one).
function Ring({
  diameter,
  opacity,
  hue,
  inputStops,
  palette,
}: {
  diameter: number;
  opacity: number;
  hue: SharedValue<number>;
  inputStops: number[];
  palette: string[];
}) {
  const style = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(hue.value, inputStops, palette),
  }));
  return (
    <Animated.View
      style={[{ position: 'absolute', width: diameter, height: diameter, borderRadius: diameter / 2, opacity }, style]}
    />
  );
}

function Blob({
  spec,
  hue,
  level,
  scheme,
  reduced,
}: {
  spec: BlobSpec;
  hue: SharedValue<number>;
  level: SharedValue<number>;
  scheme: 'dark' | 'light';
  reduced: boolean;
}) {
  const tx = useSharedValue(0);
  const ty = useSharedValue(0);

  React.useEffect(() => {
    if (reduced) return;
    // Start at one extreme and oscillate to the other, so the sweep is centred on
    // the resting position and spans the full 2·d travel from the first frame.
    tx.value = -spec.dx;
    ty.value = -spec.dy;
    tx.value = withRepeat(withTiming(spec.dx, { duration: spec.tx, easing: Easing.inOut(Easing.sin) }), -1, true);
    ty.value = withRepeat(withTiming(spec.dy, { duration: spec.ty, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => {
      cancelAnimation(tx);
      cancelAnimation(ty);
    };
  }, [reduced, spec.dx, spec.dy, spec.tx, spec.ty, tx, ty]);

  const palette = rotateCycle(scheme === 'dark' ? CYCLE_DARK : CYCLE_LIGHT, spec.phase);
  const inputStops = palette.map((_, i) => i / (palette.length - 1));
  const alphaScale = spec.alpha * (scheme === 'dark' ? 1 : LIGHT_ALPHA_SCALE);

  // Fade (level) + drift ride the container; each ring animates its own colour.
  const containerStyle = useAnimatedStyle(() => ({
    opacity: level.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
  }));

  return (
    <Animated.View
      style={[
        { position: 'absolute', left: spec.x, top: spec.y, width: spec.size, height: spec.size, alignItems: 'center', justifyContent: 'center' },
        containerStyle,
      ]}>
      {RINGS.map((ring, i) => (
        <Ring
          key={i}
          diameter={spec.size * ring.s}
          opacity={ring.o * alphaScale}
          hue={hue}
          inputStops={inputStops}
          palette={palette}
        />
      ))}
    </Animated.View>
  );
}

/** Gemini-style ambient field behind the chat: hue-cycling soft radial blobs
 *  washing side to side near the top. Shown ONLY while Lucid is thinking/streaming
 *  (`active`) as live "I'm working" feedback — fades in on a turn, fades out and
 *  unmounts when it ends. */
export function ThinkingGlow({ active, scheme }: { active: boolean; scheme: 'dark' | 'light' }) {
  const { width, height } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = React.useState(false);
  const level = useSharedValue(0);
  const hue = useSharedValue(0);

  React.useEffect(() => {
    if (active) {
      setMounted(true);
      // The fade is state indication, not decoration — run it even under Reduce Motion.
      level.value = withTiming(1, { duration: LIFT_IN_MS, easing: Easing.out(Easing.quad), reduceMotion: ReduceMotion.Never });
    } else {
      // Fade out, THEN unmount. If `active` flips back mid-fade, the branch above
      // retargets `level` and keeps it mounted, so the field never blinks.
      level.value = withTiming(0, { duration: LIFT_OUT_MS, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [active, level]);

  React.useEffect(() => {
    if (!mounted || reduced) return;
    hue.value = withRepeat(withTiming(1, { duration: HUE_MS, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(hue);
      hue.value = 0;
    };
  }, [mounted, reduced, hue]);

  if (!mounted) return null; // idle: nothing mounted, zero cost

  const band = Math.round(height * 0.42) + 100;

  // The band is hard-clipped (overflow: hidden) as a backstop; the visible bottom
  // edge is the gradient overlay — the last FADE_H px blend into the exact
  // background colour, so the wash melts into the screen with no seam.
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: band, overflow: 'hidden' }}>
      {blobSpecs(width).map((spec, i) => (
        <Blob key={i} spec={spec} hue={hue} level={level} scheme={scheme} reduced={reduced} />
      ))}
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
