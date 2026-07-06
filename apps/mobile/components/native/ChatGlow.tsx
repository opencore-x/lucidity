import * as React from 'react';
import { StyleSheet } from 'react-native';
import Animated, { useSharedValue, useAnimatedStyle, withTiming, runOnJS, Easing } from 'react-native-reanimated';
import { useFocusEffect } from 'expo-router';
import { findGlowVariant } from './glowVariants';

const REST_LEVEL = 0.4; // dimmed ambient level for rest-capable styles between messages
const FADE_IN_MS = 700;
const FADE_OUT_MS = 900;

/** Renders the user's chosen ambient glow behind the Ask Lucid chat.
 *
 *  - While Lucid is thinking (`thinking`), the glow shows at full strength.
 *  - Between messages it drops to a dimmed ambient level — but only for
 *    rest-capable styles (Soft Radial, Breathing Pulse) and only when the user
 *    left "show while idle" on. Other styles fade out and unmount when idle.
 *  - When the Ask tab isn't focused it fully unmounts, so nothing animates in the
 *    background. `style === 'none'` (or an unknown key) renders nothing. */
export function ChatGlow({
  style,
  thinking,
  idleEnabled,
  scheme,
}: {
  style: string;
  thinking: boolean;
  idleEnabled: boolean;
  scheme: 'dark' | 'light';
}) {
  const variant = findGlowVariant(style);
  const idleAllowed = idleEnabled && (variant?.restCapable ?? false);

  const [focused, setFocused] = React.useState(true);
  useFocusEffect(
    React.useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );

  const target = !focused || !variant ? 0 : thinking ? 1 : idleAllowed ? REST_LEVEL : 0;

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

  if (!mounted || !variant) return null;
  const Glow = variant.Component;
  return (
    <Animated.View pointerEvents="none" style={[StyleSheet.absoluteFill, opacity]}>
      <Glow scheme={scheme} />
    </Animated.View>
  );
}
