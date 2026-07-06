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

// A bright, Gemini-esque sweep: cool blue/teal into warm lime/yellow. The order
// matters — the warm brights (lime → yellow) stay ADJACENT so blue never blends
// DIRECTLY into yellow (that overlap turns a muddy grey-green). Cool→green→warm
// reads as one iridescent wash; only the loop wrap (yellow→blue) ever adjoins them,
// and they're rarely both dominant at once.
const CYCLE_DARK = ['#4C6FFF', '#2FB6C9', '#37C77B', '#A8E063', '#FDD663'];
//                   blue        teal       green      lime       yellow
// Pastel counterparts for light mode — a watercolor wash over white, not neon.
const CYCLE_LIGHT = ['#9DB2FF', '#8AD6DF', '#93DDAB', '#C9ED8F', '#FCE588'];
const LIGHT_ALPHA_SCALE = 0.6;

// Shown ONLY while Lucid is thinking/streaming: fades in when a turn starts, fades
// out and unmounts when it settles — no idle animation, nothing drawn at rest.
const LIFT_IN_MS = 650;
const LIFT_OUT_MS = 1100;
const HUE_MS = 9000; // rapid hue drift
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
};

// Confined to the top ~30%: each blob's CENTRE sits off the top edge, so only its
// lower crescent dips into the top third and fades into the black background below.
// A blob's lowest point is `y + size`; keeping that ≲ 0.6·w holds the colour in the
// top third on a tall phone. Edges live off-screen, so the round shape never shows
// even without extreme blur (which would just darken the brights). Higher alpha keeps
// the warm stops vivid under the blur.
function blobSpecs(w: number): BlobSpec[] {
  return [
    { size: w * 1.25, x: -w * 0.35, y: -w * 0.85, dx: 80, dy: 55, tx: 6000, ty: 8200, alpha: 0.7, phase: 0 },
    { size: w * 1.15, x: w * 0.3, y: -w * 0.75, dx: 90, dy: 48, tx: 7400, ty: 5200, alpha: 0.7, phase: 1 },
    { size: w * 1.45, x: -w * 0.2, y: -w * 0.95, dx: 66, dy: 66, tx: 9000, ty: 6400, alpha: 0.55, phase: 2 },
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
  const alpha = spec.alpha * (scheme === 'dark' ? 1 : LIGHT_ALPHA_SCALE);

  const style = useAnimatedStyle(() => ({
    backgroundColor: interpolateColor(hue.value, [0, 0.25, 0.5, 0.75, 1], palette),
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

  // Hard-clipped to the top 40% (overflow: hidden) so no amount of blur spread can
  // leak colour into the lower screen — the field is a top band that fades to black.
  return (
    <View pointerEvents="none" style={{ position: 'absolute', top: 0, left: 0, right: 0, height: '40%', overflow: 'hidden' }}>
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
