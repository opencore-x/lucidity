import * as React from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS, Easing } from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { AuroraGlow } from './glowVariants';

const FADE_IN_MS = 700;
const FADE_OUT_MS = 900;

/** Renders the Aurora ambient glow behind the Ask Lucid chat.
 *
 *  - While Lucid is thinking (`thinking`), the glow fades in to full strength;
 *    between messages it fades out and unmounts.
 *  - When the Ask tab isn't focused it fully unmounts, so nothing animates in the
 *    background. */
export function ChatGlow({
  thinking,
  scheme,
}: {
  thinking: boolean;
  scheme: 'dark' | 'light';
}) {
  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  const target = focused && thinking ? 1 : 0;

  const level = useSharedValue(0);
  const [mounted, setMounted] = React.useState(false);

  React.useEffect(() => {
    if (target > 0) {
      setMounted(true);
      level.value = withTiming(target, { duration: FADE_IN_MS, easing: Easing.out(Easing.quad) });
    } else {
      level.value = withTiming(0, { duration: FADE_OUT_MS }, (finished) => {
        if (finished) runOnJS(setMounted)(false);
      });
    }
  }, [target, level]);

  const opacity = useAnimatedStyle(() => ({ opacity: level.value }));

  if (!mounted) return null;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, opacity]}>
      <AuroraGlow scheme={scheme} />
    </Animated.View>
  );
}
