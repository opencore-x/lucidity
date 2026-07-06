import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  useAnimatedProps,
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
import { Svg, Defs, RadialGradient, Stop, Rect } from 'react-native-svg';

const AnimatedStop = Animated.createAnimatedComponent(Stop);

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

// Start each streak at a different point in the cycle so the field always shows
// 2–3 distinct hues at once instead of one screen-wide color.
function rotateCycle(cycle: string[], phase: number): string[] {
  const stops = cycle.slice(0, -1);
  const rotated = [...stops.slice(phase), ...stops.slice(0, phase)];
  return [...rotated, rotated[0]!];
}

type BlobSpec = {
  w: number;
  h: number; // ellipse box — wider than tall, so it reads as a horizontal wash, not a ball
  x: number;
  y: number; // resting top-left offset; negatives bleed off-screen
  dx: number;
  dy: number; // sweep amplitude: oscillates −d…+d (negative = opposite phase)
  tx: number;
  ty: number; // sweep period per axis — mismatched so the wander never reads as a loop
  alpha: number; // core opacity of the radial gradient
  phase: number; // offset into the hue cycle
};

// The softness is intrinsic to each blob's radial gradient (opaque core →
// transparent rim), so there is no circular outline to see and no blur pass to
// darken the field. Motion is a slow side-to-side wash with a slower vertical
// breathe, concentrated near the top like Gemini's.
function blobSpecs(w: number): BlobSpec[] {
  return [
    { w: w * 1.7, h: w * 1.0, x: -w * 0.55, y: -w * 0.55, dx: w * 0.22, dy: 34, tx: 7000, ty: 11000, alpha: 0.55, phase: 0 },
    { w: w * 1.6, h: w * 1.05, x: w * 0.2, y: -w * 0.45, dx: -w * 0.26, dy: 30, tx: 9000, ty: 8000, alpha: 0.55, phase: 1 },
    { w: w * 2.0, h: w * 1.2, x: -w * 0.5, y: -w * 0.3, dx: w * 0.2, dy: 44, tx: 8000, ty: 13000, alpha: 0.42, phase: 3 },
  ];
}

function Blob({
  spec,
  id,
  hue,
  level,
  scheme,
  reduced,
}: {
  spec: BlobSpec;
  id: string;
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
  const alpha = spec.alpha * (scheme === 'dark' ? 1 : LIGHT_ALPHA_SCALE);

  // Fade (level) and drift ride the container's own style — guaranteed to work —
  // so the glow always appears and fades. Only the hue cycle rides the SVG stop
  // colours via animatedProps; if that ever no-ops it degrades to static hues.
  const containerStyle = useAnimatedStyle(() => ({
    opacity: level.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
  }));

  const colorProps = useAnimatedProps(() => ({
    stopColor: interpolateColor(hue.value, inputStops, palette),
  }));

  return (
    <Animated.View
      style={[
        { position: 'absolute', left: spec.x, top: spec.y, width: spec.w, height: spec.h },
        containerStyle,
      ]}>
      <Svg width="100%" height="100%">
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" rx="50%" ry="50%">
            <AnimatedStop offset="0" stopColor={palette[0]} stopOpacity={alpha} animatedProps={colorProps} />
            <AnimatedStop offset="0.55" stopColor={palette[0]} stopOpacity={alpha * 0.35} animatedProps={colorProps} />
            <AnimatedStop offset="1" stopColor={palette[0]} stopOpacity={0} animatedProps={colorProps} />
          </RadialGradient>
        </Defs>
        <Rect x="0" y="0" width="100%" height="100%" fill={`url(#${id})`} />
      </Svg>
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
        <Blob key={i} id={`thinking-glow-${i}`} spec={spec} hue={hue} level={level} scheme={scheme} reduced={reduced} />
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
