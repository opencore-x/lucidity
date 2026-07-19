import * as React from 'react';
import { View, useWindowDimensions } from 'react-native';
import Animated, {
  useSharedValue,
  useAnimatedStyle,
  withTiming,
  useReducedMotion,
  Easing,
} from 'react-native-reanimated';
import { useDrift, useLoop, SoftDisc, BLUE, TEAL, VIOLET } from '../glowVariants';

/** Which part of the screen the glow occupies, measured from the bottom edge. */
const BAND = 0.32;

/**
 * How bright the glow sits in each state. Listening is the loudest because it's the only state
 * where the glow is telling you the mic is actually open — getting that wrong means the app
 * appears to be listening when it isn't.
 */
const LEVEL = { idle: 0, listening: 1, thinking: 0.5, speaking: 0.8 } as const;
export type GlowState = keyof typeof LEVEL;

const FADE_IN_MS = 420;
const FADE_OUT_MS = 700;

/**
 * The ambient glow behind the global voice overlay (#326).
 *
 * A band rising from the bottom edge, under the waveform. Deliberately **not** {@link ChatGlow}:
 * that one is route-scoped (it unmounts via `useFocusEffect`) and fills the whole screen behind a
 * chat, whereas this sits over whatever screen you summoned Lucid from and must leave it readable.
 *
 * The fade to transparent is structural rather than painted. Existing variants in `glowVariants`
 * finish with a linear gradient into the opaque theme background, which is right when they sit
 * behind chat content on a solid backdrop — here it would drop a grey slab over your content.
 * Instead the discs are radial gradients whose centres sit at or below the bottom edge, so their
 * own falloff does the fading and every pixel above them is genuinely transparent.
 *
 * State drives brightness, not amplitude: the STT engines expose no level (see
 * `LucidComposer.tsx:80`), so a bar-by-bar reactive glow would be a fiction. Real reactivity is a
 * follow-up and only honest on the TTS side, where Kokoro hands back the full PCM buffer.
 */
export function BottomGlow({ state }: { state: GlowState }) {
  const { width: w, height: h } = useWindowDimensions();
  const reduced = useReducedMotion();
  const band = Math.round(h * BAND);

  // Breathing is what keeps `thinking` from reading as a frozen gradient — it's the one state with
  // no other motion behind it (nobody is talking).
  const breathe = useLoop(4200, reduced, true);
  const drift = useDrift(26, 14, 9000, 7000, reduced);

  const level = useSharedValue(0);
  const [mounted, setMounted] = React.useState(false);

  const target = LEVEL[state];
  React.useEffect(() => {
    if (target > 0) {
      setMounted(true);
      level.value = withTiming(target, { duration: FADE_IN_MS, easing: Easing.out(Easing.quad) });
    } else {
      level.value = withTiming(0, { duration: FADE_OUT_MS });
    }
  }, [target, level]);

  const wrap = useAnimatedStyle(() => ({
    opacity: level.value,
    transform: [
      { translateX: drift.x.value },
      { translateY: drift.y.value },
      // A gentle swell so the band feels alive even when nothing is moving through it.
      { scale: 0.94 + breathe.value * 0.08 },
    ],
  }));

  if (!mounted) return null;

  // Discs are anchored below the bottom edge so only their upper falloff is visible — that arc is
  // the gradient. Sizes are deliberately wider than the screen so no disc edge is ever visible.
  const disc = w * 1.4;
  const sink = disc * 0.58; // how far past the bottom edge each centre sits

  return (
    <View
      pointerEvents="none"
      style={{ position: 'absolute', left: 0, right: 0, bottom: 0, height: band, overflow: 'hidden' }}>
      <Animated.View style={[{ flex: 1 }, wrap]}>
        <View style={{ position: 'absolute', left: -w * 0.3, bottom: -sink }}>
          <SoftDisc size={disc} color={BLUE} id="vg-blue" coreOpacity={0.55} />
        </View>
        <View style={{ position: 'absolute', left: w * 0.15, bottom: -sink * 0.9 }}>
          <SoftDisc size={disc * 0.9} color={TEAL} id="vg-teal" coreOpacity={0.4} />
        </View>
        <View style={{ position: 'absolute', left: -w * 0.05, bottom: -sink * 1.05 }}>
          <SoftDisc size={disc * 1.1} color={VIOLET} id="vg-violet" coreOpacity={0.35} />
        </View>
      </Animated.View>
    </View>
  );
}
