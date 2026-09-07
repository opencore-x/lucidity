import * as React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
  withRepeat,
  withTiming,
} from 'react-native-reanimated';

/**
 * The travelling bars for the Android voice overlay, the counterpart to `RecordingWaveform`'s
 * SwiftUI version in `LucidComposer`.
 *
 * Not a twin of that one and deliberately not named like one: the iOS bars are an `HStack` of
 * `scaleEffect` modifiers driven by SwiftUI's own repeating animation, and the only thing the two
 * share is the shape of the motion. This is Reanimated, on the UI thread, so nothing about it
 * needs the shim.
 *
 * `active` separates the two states a session has: listening (bars travelling, full strength) and
 * idle between turns (bars settled and dimmed, waiting for a tap). Without that distinction a
 * persistent waveform would claim to be listening the entire time, which is the one thing this
 * control must never get wrong.
 */

/** Kept in step with the iOS waveform (`LucidComposer`'s WAVE_* constants) so the two read as
 *  the same object. */
const BARS = 24;
const BAR_W = 4;
const BAR_H = 58;
const MIN_SCALE = 0.28;
const HALF_CYCLE_MS = 600;
/** Per-bar delay. Small enough that the crest reads as one wave travelling rather than as bars
 *  taking turns. */
const PHASE_STEP_MS = 60;

/** How tall the tap target is. The bars are the only thing in the overlay you press deliberately,
 *  so the whole strip is the target rather than the ink: a near-miss must not end the session
 *  mid-thought. */
export const WAVE_BOX = 68;

function Bar({ index, active, color }: { index: number; active: boolean; color: string }) {
  const reduced = useReducedMotion();
  const scale = useSharedValue(MIN_SCALE);

  React.useEffect(() => {
    cancelAnimation(scale);
    if (!active || reduced) {
      // Settling rather than snapping, so stopping reads as the wave coming to rest. Reduced
      // motion holds the bars at a visible height instead: the strip still has to look like a
      // control, it just does not move.
      scale.value = withTiming(reduced && active ? 0.7 : MIN_SCALE, { duration: 220 });
      return;
    }
    scale.value = withDelay(
      // Counted from the far end so the crest travels toward the leading edge, matching iOS.
      (BARS - 1 - index) * PHASE_STEP_MS,
      withRepeat(
        withTiming(1, { duration: HALF_CYCLE_MS, easing: Easing.inOut(Easing.ease) }),
        -1,
        true
      )
    );
    return () => cancelAnimation(scale);
  }, [active, reduced, index, scale]);

  const style = useAnimatedStyle(() => ({ transform: [{ scaleY: scale.value }] }));

  return (
    <Animated.View
      style={[
        { width: BAR_W, height: BAR_H, borderRadius: BAR_W / 2, backgroundColor: color },
        style,
      ]}
    />
  );
}

export function AndroidWaveform({
  color,
  active,
  onPress,
}: {
  color: string;
  active: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      onPress={onPress}
      accessibilityRole="button"
      accessibilityLabel={active ? 'Stop listening and send' : 'Start listening'}
      android_ripple={{ color: '#8E8E9333' }}
      style={styles.strip}>
      <View style={[styles.bars, { opacity: active ? 1 : 0.4 }]}>
        {Array.from({ length: BARS }, (_, i) => (
          <Bar key={i} index={i} active={active} color={color} />
        ))}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  strip: { height: WAVE_BOX, justifyContent: 'center', paddingHorizontal: 20 },
  bars: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    height: BAR_H,
  },
});
