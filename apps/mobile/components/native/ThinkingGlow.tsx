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

// Shown ONLY while Lucid is thinking/streaming: fades in when a turn starts, fades
// out and unmounts when it settles — no idle animation, nothing drawn at rest.
const LIFT_IN_MS = 650;
const LIFT_OUT_MS = 1100;
const HUE_MS = 6000; // full 8-stop wheel in 6s ≈ Gemini's measured ~0.8s per hue stop
const BLUR_BASE = 85; // near-max so the round edge fully dissolves
const BLUR_LIFT = 10;

// Start each blob at a different point in the cycle so the field always shows
// 2–3 distinct hues at once instead of one screen-wide color.
function rotateCycle(cycle: string[], phase: number): string[] {
  const stops = cycle.slice(0, -1);
  const rotated = [...stops.slice(phase), ...stops.slice(0, phase)];
  return [...rotated, rotated[0]!];
}

type BlobSpec = {
  size: number; // diameter
  x: number;
  y: number; // resting top-left offset — negatives bleed off-screen
  dx: number;
  dy: number; // drift amplitude
  tx: number;
  ty: number; // drift period per axis — mismatched so the wander never reads as a loop
  alpha: number;
  phase: number; // offset into the hue cycle
  dark?: boolean; // negative-space blob: background-coloured shadow inside the wash
};

// Gemini's wash saturates the top edge and fades out around mid-screen, so the
// bright cores sit off the top edge while the lower crescents reach ~50% of screen
// height (≈ 1.1·w on a tall phone; a blob's lowest point is `y + size`). Everything
// stays ≳ 0.2·w above the 60% clip line so the blurred falloff completes before the
// hard edge. The `dark` blob is the trick behind Gemini's drifting "mountain"
// silhouette: a background-coloured shadow moving INSIDE the wash keeps it organic
// smoke instead of a flat gradient — and dark-on-dark can't show a clip seam.
function blobSpecs(w: number): BlobSpec[] {
  return [
    { size: w * 1.6, x: -w * 0.5, y: -w * 0.9, dx: 90, dy: 70, tx: 3400, ty: 4600, alpha: 0.75, phase: 0 },
    { size: w * 1.5, x: w * 0.25, y: -w * 0.75, dx: 110, dy: 60, tx: 4200, ty: 2900, alpha: 0.75, phase: 1 },
    { size: w * 1.8, x: -w * 0.3, y: -w * 0.7, dx: 80, dy: 90, tx: 5000, ty: 3600, alpha: 0.6, phase: 3 },
    { size: w * 1.0, x: w * 0.15, y: w * 0.2, dx: 120, dy: 100, tx: 3000, ty: 4200, alpha: 0.5, phase: 0, dark: true },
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
    tx.value = withRepeat(withTiming(spec.dx, { duration: spec.tx, easing: Easing.inOut(Easing.sin) }), -1, true);
    ty.value = withRepeat(withTiming(spec.dy, { duration: spec.ty, easing: Easing.inOut(Easing.sin) }), -1, true);
    return () => {
      cancelAnimation(tx);
      cancelAnimation(ty);
    };
  }, [reduced, spec.dx, spec.dy, spec.tx, spec.ty, tx, ty]);

  const palette = rotateCycle(scheme === 'dark' ? CYCLE_DARK : CYCLE_LIGHT, spec.phase);
  const inputStops = palette.map((_, i) => i / (palette.length - 1));
  const negative = scheme === 'dark' ? '#000000' : '#FFFFFF';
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
          width: spec.size,
          height: spec.size,
          borderRadius: spec.size / 2,
        },
        style,
      ]}
    />
  );
}

/** Gemini-style ambient field behind the chat: hue-cycling blobs drifting under a
 *  native blur. Shown ONLY while Lucid is thinking/streaming (`active`) as live
 *  "I'm working" feedback — fades in on a turn, fades out and unmounts when it ends. */
export function ThinkingGlow({ active, scheme }: { active: boolean; scheme: 'dark' | 'light' }) {
  const { width } = useWindowDimensions();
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

  // Hard-clipped to the top 60% (overflow: hidden) so no amount of blur spread can
  // leak colour into the lower screen; the colour itself fades out around ~50%, so
  // the clip edge stays invisible and the field melts into black like Gemini's.
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '60%', overflow: 'hidden' }}>
      {blobSpecs(width).map((spec, i) => (
        <Blob key={i} spec={spec} hue={hue} level={level} scheme={scheme} reduced={reduced} />
      ))}
      <AnimatedBlurView
        animatedProps={blurProps}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
    </View>
  );
}
