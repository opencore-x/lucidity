import * as React from 'react';
import { Platform, StyleSheet, useWindowDimensions } from 'react-native';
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

// Hue cycle anchored on the app accent (#0A84FF): blue → teal → green → violet.
// The last stop repeats the first so the linear 0→1 loop wraps seamlessly.
const CYCLE_DARK = ['#0A84FF', '#2BC8C8', '#34C77B', '#A759F2', '#0A84FF'];
// Pastel counterparts for light mode — a watercolor wash over white, not neon.
const CYCLE_LIGHT = ['#5EA8FF', '#58D6C9', '#7BDCA4', '#C79BF2', '#5EA8FF'];
const LIGHT_ALPHA_SCALE = 0.65;

const FADE_IN_MS = 700;
const FADE_OUT_MS = 900;
const HUE_MS = 16000;
const BLUR_MAX = 50;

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

function blobSpecs(w: number): BlobSpec[] {
  return [
    { size: w * 1.25, x: -w * 0.45, y: -w * 0.55, dx: 55, dy: 70, tx: 13000, ty: 17000, alpha: 0.3, phase: 0 },
    { size: w * 1.05, x: w * 0.4, y: -w * 0.35, dx: 70, dy: 50, tx: 19000, ty: 11000, alpha: 0.3, phase: 1 },
    { size: w * 1.4, x: -w * 0.6, y: w * 0.55, dx: 45, dy: 90, tx: 23000, ty: 15000, alpha: 0.2, phase: 3 },
  ];
}

function Blob({
  spec,
  hue,
  progress,
  scheme,
  reduced,
}: {
  spec: BlobSpec;
  hue: SharedValue<number>;
  progress: SharedValue<number>;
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
    opacity: alpha * progress.value,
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

/** Gemini-style ambient glow behind the chat while Lucid is thinking/streaming:
 *  hue-cycling blobs drifting under a native blur, fading in when a turn starts
 *  and back out when it settles. Renders nothing (and animates nothing) at idle. */
export function ThinkingGlow({ active, scheme }: { active: boolean; scheme: 'dark' | 'light' }) {
  const { width } = useWindowDimensions();
  const reduced = useReducedMotion();
  const [mounted, setMounted] = React.useState(false);
  const progress = useSharedValue(0);
  const hue = useSharedValue(0);

  React.useEffect(() => {
    if (active) {
      setMounted(true);
      // The fade is state indication, not decoration — run it even under Reduce Motion.
      progress.value = withTiming(1, {
        duration: FADE_IN_MS,
        easing: Easing.out(Easing.quad),
        reduceMotion: ReduceMotion.Never,
      });
    } else {
      // Fade out, THEN unmount. The fade doubles as a grace window: if `active`
      // flips back mid-fade, the branch above retargets progress with no remount.
      progress.value = withTiming(0, { duration: FADE_OUT_MS, reduceMotion: ReduceMotion.Never }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [active, progress]);

  React.useEffect(() => {
    if (!mounted || reduced) return;
    hue.value = withRepeat(withTiming(1, { duration: HUE_MS, easing: Easing.linear }), -1, false);
    return () => {
      cancelAnimation(hue);
      hue.value = 0;
    };
  }, [mounted, reduced, hue]);

  // Animating `intensity` (a fractional UIViewPropertyAnimator under the hood) is
  // the artifact-free way to fade a UIVisualEffectView — never alpha on the effect.
  const blurProps = useAnimatedProps(() => ({ intensity: BLUR_MAX * progress.value }));

  if (Platform.OS !== 'ios' || !mounted) return null;

  return (
    <Animated.View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {blobSpecs(width).map((spec, i) => (
        <Blob key={i} spec={spec} hue={hue} progress={progress} scheme={scheme} reduced={reduced} />
      ))}
      <AnimatedBlurView
        animatedProps={blurProps}
        tint={scheme === 'dark' ? 'dark' : 'light'}
        style={StyleSheet.absoluteFill}
        pointerEvents="none"
      />
    </Animated.View>
  );
}
