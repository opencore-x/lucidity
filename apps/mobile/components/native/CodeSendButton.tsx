import * as React from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation, Easing, ReduceMotion, useAnimatedProps, useAnimatedStyle,
  useReducedMotion, useSharedValue, withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import * as Haptics from 'expo-haptics';
import Svg, { Circle } from 'react-native-svg';

const HOLD_MS = 1000;
const PREVIEW_MS = 275;
const HIT_SIZE = 44;
const RING_RADIUS = 16;
const RING_LENGTH = 2 * Math.PI * RING_RADIUS;
const AnimatedCircle = Animated.createAnimatedComponent(Circle);

export function CodeSendButton({ children, disabled, hasDraft, label, color, turnId, onPress, onSteer }: {
  children: React.ReactNode;
  disabled: boolean;
  hasDraft: boolean;
  label: string;
  color: string;
  turnId?: string;
  onPress: () => void;
  onSteer: (expectedTurnId: string) => void;
}) {
  const previewClock = useSharedValue(0);
  const previewShown = useSharedValue(false);
  const progress = useSharedValue(0);
  const growth = useSharedValue(0);
  const currentTurn = useSharedValue(turnId);
  const reduceMotion = useReducedMotion();
  const actions = React.useRef({ onPress, onSteer });
  React.useLayoutEffect(() => {
    actions.current = { onPress, onSteer };
    currentTurn.set(turnId);
  }, [currentTurn, onPress, onSteer, turnId]);

  const activate = React.useCallback(() => actions.current.onPress(), []);
  const begin = React.useCallback(() => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
  }, []);
  const complete = React.useCallback((requestId: string) => {
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
    actions.current.onSteer(requestId);
  }, []);

  const gesture = React.useMemo(() =>
    Gesture.LongPress().enabled(!disabled)
      .minDuration(0).maxDistance(HIT_SIZE * Math.SQRT2).shouldCancelWhenOutside(true)
      // The worklet schedules callbacks that read the latest actions on the JS thread.
      // eslint-disable-next-line react-hooks/refs
      .onStart(() => {
        const target = currentTurn.get();
        if (!hasDraft || !target) return;
        previewClock.set(0);
        previewClock.set(withTiming(1, { duration: PREVIEW_MS, reduceMotion: ReduceMotion.Never }, ready => {
          if (!ready || currentTurn.get() !== target) return;
          // The same transition starts feedback and commits this press to steering.
          previewShown.set(true);
          growth.set(withTiming(1, { duration: 140 }));
          scheduleOnRN(begin);
          progress.set(0.01);
          progress.set(withTiming(1, {
            duration: HOLD_MS - PREVIEW_MS, easing: Easing.linear, reduceMotion: ReduceMotion.Never,
          }, filled => {
            if (filled) scheduleOnRN(complete, target);
          }));
        }));
      })
      // eslint-disable-next-line react-hooks/refs
      .onFinalize((_, released) => {
        const showedPreview = previewShown.get();
        cancelAnimation(previewClock);
        cancelAnimation(progress);
        if (showedPreview) {
          previewShown.set(false);
          growth.set(withTiming(0, { duration: 140 }));
        }
        if (released && !showedPreview) scheduleOnRN(activate);
      }),
  [activate, begin, complete, currentTurn, disabled, growth, hasDraft, previewClock, previewShown, progress]);

  const face = useAnimatedStyle(() => ({
    transform: [{ scale: reduceMotion ? 1 : 1 + 0.2 * growth.get() }],
  }));
  const ring = useAnimatedProps(() => ({
    opacity: previewShown.get() ? 1 : 0,
    strokeDashoffset: RING_LENGTH * (1 - progress.get()),
  }));

  return (
    <GestureDetector gesture={gesture}>
      <View collapsable={false} style={styles.hitTarget} testID="code-send"
        accessible accessibilityRole="button" accessibilityLabel={label}
        accessibilityState={{ disabled, busy: label === 'Sending message' }}
        accessibilityActions={hasDraft && turnId
          ? [{ name: 'activate' }, { name: 'steer', label: 'Send to current turn' }]
          : [{ name: 'activate' }]}
        onAccessibilityTap={() => { if (!disabled) activate(); }}
        onAccessibilityAction={({ nativeEvent }) => {
          if (disabled) return;
          if (nativeEvent.actionName === 'steer' && hasDraft && turnId) complete(turnId);
          if (nativeEvent.actionName === 'activate') activate();
        }}>
        <Animated.View pointerEvents="none" style={[styles.face, face]} importantForAccessibility="no-hide-descendants">
          {children}
          <Svg width={36} height={36} style={StyleSheet.absoluteFill}>
            <AnimatedCircle animatedProps={ring} cx={18} cy={18} r={RING_RADIUS} fill="none"
              stroke={color} strokeWidth={2} strokeLinecap="round" strokeDasharray={[RING_LENGTH, RING_LENGTH]}
              rotation={-90} originX={18} originY={18} />
          </Svg>
        </Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  hitTarget: { width: HIT_SIZE, height: HIT_SIZE, alignItems: 'center', justifyContent: 'center' },
  face: { width: 36, height: 36, alignItems: 'center', justifyContent: 'center' },
});
