import * as React from 'react';
import { Platform, StyleSheet, View, useWindowDimensions } from 'react-native';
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
import { BlurView } from 'expo-blur';

const AnimatedBlurView = Animated.createAnimatedComponent(BlurView);

// A full walk of the color wheel, like Gemini's field (frame-by-frame it cycles
// blue → teal → green → lime → yellow → amber → magenta → purple and back). Every
// neighbouring pair is adjacent in hue — including the purple→blue loop wrap — so
// no blend ever crosses the wheel and turns muddy.
const CYCLE_DARK = ['#4C6FFF', '#2FB6C9', '#37C77B', '#A8E063', '#FDD663', '#FF9F45', '#F0619E', '#9B5CFF'];
//                   blue        teal       green      lime       yellow     orange     magenta    purple
// Pastel counterparts for light mode — a watercolor wash over white, not neon.
const CYCLE_LIGHT = ['#9DB2FF', '#8AD6DF', '#93DDAB', '#C9ED8F', '#FCE588', '#FFC894', '#F7AFD0', '#C5AEFF'];
const LIGHT_ALPHA_SCALE = 0.6;

// Must match THEME background (hsl(0 0% 3.9%) ≈ #0A0A0A) so the fade lands on
// exactly the screen colour — any mismatch reads as a faint seam.
const BG = { dark: '#0A0A0A', light: '#FFFFFF' } as const;

// Shown ONLY while Lucid is thinking/streaming: fades in when a turn starts, fades
// out and unmounts when it settles — no idle animation, nothing drawn at rest.
const LIFT_IN_MS = 650;
const LIFT_OUT_MS = 1100;
const HUE_MS = 6000; // full 8-stop wheel in 6s ≈ Gemini's measured ~0.8s per hue stop
const BLUR_BASE = 85; // near-max so streak edges fully dissolve
const BLUR_LIFT = 10;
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
  h: number; // pill dimensions — much wider than tall, so blurred it reads as a streak, not a ball
  x: number;
  y: number; // resting top-left offset — negatives bleed off-screen
  dx: number;
  dy: number; // sweep amplitude: oscillates −dx…+dx (negative dx = opposite phase)
  tx: number;
  ty: number; // sweep period per axis
  alpha: number;
  phase: number; // offset into the hue cycle
  dark?: boolean; // negative-space blob: background-coloured shadow inside the wash
};

// Gemini's motion is a fast HORIZONTAL wash — colour sweeps side-to-side across the
// band — so the dominant axis here is x: each streak travels ~0.8–1.1× the screen
// width per leg in ~2.5–3s, with only a slow vertical breathe. The wide pill shape
// plus max blur means no circular silhouette survives. The `dark` streak is the
// trick behind Gemini's drifting "mountain": a background-coloured shadow moving
// INSIDE the wash keeps it organic smoke instead of a flat gradient. Vertically the
// colour ends ~0.85·w down and the bottom FADE_H px are gradient-faded to the
// background, so nothing ever touches the container's hard clip edge.
function blobSpecs(w: number): BlobSpec[] {
  return [
    { w: w * 1.7, h: w * 0.95, x: -w * 0.6, y: -w * 0.5, dx: w * 0.45, dy: 28, tx: 2600, ty: 4700, alpha: 0.75, phase: 0 },
    { w: w * 1.6, h: w * 1.0, x: w * 0.15, y: -w * 0.4, dx: -w * 0.5, dy: 34, tx: 3200, ty: 3800, alpha: 0.75, phase: 1 },
    { w: w * 2.0, h: w * 1.1, x: -w * 0.45, y: -w * 0.3, dx: w * 0.4, dy: 40, tx: 2900, ty: 5100, alpha: 0.6, phase: 3 },
    { w: w * 1.2, h: w * 0.8, x: w * 0.05, y: w * 0.05, dx: -w * 0.55, dy: 48, tx: 2400, ty: 4300, alpha: 0.5, phase: 0, dark: true },
  ];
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
    // the resting position and spans the full 2·dx travel from the first frame.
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
  const negative = BG[scheme];
  const alpha = spec.alpha * (scheme === 'dark' ? 1 : LIGHT_ALPHA_SCALE);

  const style = useAnimatedStyle(() => ({
    backgroundColor: spec.dark ? negative : interpolateColor(hue.value, inputStops, palette),
    opacity: alpha * level.value,
    transform: [{ translateX: tx.value }, { translateY: ty.value }],
  }));

  return (
    <Animated.View
      style={[
        {
          position: 'absolute',
          left: spec.x,
          top: spec.y,
          width: spec.w,
          height: spec.h,
          borderRadius: Math.min(spec.w, spec.h) / 2,
        },
        style,
      ]}
    />
  );
}

/** Gemini-style ambient field behind the chat: hue-cycling streaks sweeping under a
 *  native blur. Shown ONLY while Lucid is thinking/streaming (`active`) as live
 *  "I'm working" feedback — fades in on a turn, fades out and unmounts when it ends. */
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
    if (!mounted || reduced || Platform.OS !== 'ios') return;
    hue.value = withRepeat(withTiming(1, { duration: HUE_MS, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(hue);
      hue.value = 0;
    };
  }, [mounted, reduced, hue]);

  // Animating `intensity` (a fractional UIViewPropertyAnimator under the hood) is
  // the artifact-free way to drive a UIVisualEffectView — never alpha on the effect.
  const blurProps = useAnimatedProps(() => ({ intensity: (BLUR_BASE + BLUR_LIFT) * level.value }));

  if (Platform.OS !== 'ios' || !mounted) return null;

  const band = Math.round(height * 0.4) + 100;

  // The band is hard-clipped (overflow: hidden) as a backstop, but the visible
  // bottom edge is the gradient overlay: the last FADE_H px blend into the exact
  // background colour, so the wash melts into black with no seam.
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: band, overflow: 'hidden' }}>
      {blobSpecs(width).map((spec, i) => (
        <Blob key={i} spec={spec} hue={hue} level={level} scheme={scheme} reduced={reduced} />
      ))}
      <AnimatedBlurView
        animatedProps={blurProps}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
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
