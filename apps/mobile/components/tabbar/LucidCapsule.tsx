import * as React from 'react';
import { useCallback, useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, {
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { Square, Zap } from 'lucide-react-native';

import GlassMaterial from './GlassMaterial';
import { GlowOverlay } from './GlowOverlay';
import { LucidMark } from './LucidMark';
import { useEnvStore } from '@/stores/envStore';
import { useActStore } from '@/stores/actStore';
import { selectionTick } from './haptics';
import {
  COLORS,
  ICON_SIZE,
  ICON_STROKE_WIDTH,
  LUCID_BUTTON_SIZE,
  PILL_HEIGHT,
  SPRING_BOUNCY,
  liquidGlassTransform,
} from './theme';

const LUCID_HALF = LUCID_BUTTON_SIZE / 2;
const GLOW_SIZE = 120;
/** A shade under a tab glyph: it's a solid fill rather than a stroke, so matching ICON_SIZE would
 *  read heavier than everything around it. */
const STOP_GLYPH_SIZE = ICON_SIZE - 4;

/**
 * Lucid's detached capsule — same press and deformation treatment as the reference's search button.
 *
 * Detached precisely because it is *not* a route: it fires the voice overlay on whatever screen
 * you're already reading, which is exactly what a native tab could never do (the navigator emits
 * `tabPress` without `canPreventDefault` and dispatches `JUMP_TO` regardless).
 *
 * Shared by both chromes without a single change, because nothing about it is a layout: the bar
 * puts it beside the pill and the rail puts it under the capsule, and in each case it is the same
 * control doing the same two jobs. It was duplicated once and that is the kind of copy that goes
 * quietly stale — the stop state in particular is three interacting pieces, and a rail whose stop
 * button had drifted would only show it during a streaming turn.
 */
export function LucidCapsule({
  onLucidPress,
  stopAction,
}: {
  onLucidPress: () => void;
  /**
   * Cut the focused chat's streaming reply short. Non-null → the capsule becomes a red stop button
   * for as long as the turn runs, and reverts to the Lucid mark when it settles (see
   * `stores/chatStopStore.ts` for why the chrome owns this).
   */
  stopAction?: (() => void) | null;
}) {
  // The capsule wears two jobs. Read the current one through a ref so the identity handed to the
  // gesture hook never changes: it memoizes on that callback, and rebuilding the gesture mid-turn
  // would drop a touch already in flight (the very touch that's trying to stop the reply).
  const stopping = stopAction != null;
  // Set to Act, the same button opens the Act pill instead of the overlay, so it says so.
  const trial = useEnvStore((s) => s.autoHandoffTrial);
  const savedTarget = useEnvStore((s) => s.voiceTarget);
  const target = useActStore((s) => s.target);
  const act = (trial ? target : savedTarget) === 'act';
  const stopRef = useRef(stopAction);
  useEffect(() => {
    stopRef.current = stopAction;
  }, [stopAction]);
  const onPress = useCallback(() => {
    const stop = stopRef.current;
    if (stop) stop();
    else onLucidPress();
  }, [onLucidPress]);

  const onLongPress = useCallback(() => {
    if (stopRef.current) return;
    if (!useEnvStore.getState().autoHandoffTrial) useEnvStore.getState().setVoiceTarget('ask');
    useActStore.getState().chat();
  }, []);
  const { gesture, style, touchX, touchY, glowProgress } = useLucidButtonGestures(onPress, onLongPress);

  // Cross-fade rather than swap: the glyph changes under a thumb that may already be resting there,
  // and an instant flip reads as the Lucid button having done something strange. Slow enough to
  // register as a state change, quick enough not to feel like a transition you're waiting on.
  const stopProgress = useSharedValue(0);
  useEffect(() => {
    stopProgress.set(withTiming(stopping ? 1 : 0, { duration: 200 }));
  }, [stopping, stopProgress]);
  const markStyle = useAnimatedStyle(() => ({ opacity: 1 - stopProgress.get() }));
  const stopStyle = useAnimatedStyle(() => ({ opacity: stopProgress.get() }));

  return (
    <GestureDetector gesture={gesture}>
      <Animated.View
        accessible
        accessibilityRole="button"
        accessibilityLabel={stopping ? 'Stop reply' : act ? 'Quick actions' : 'Chat with Lucid'}
        accessibilityHint={stopping ? undefined : 'Long-press to chat directly with Lucid'}
        accessibilityActions={[{ name: 'activate' }, { name: 'longpress', label: 'Chat with Lucid' }]}
        onAccessibilityAction={(event) => event.nativeEvent.actionName === 'longpress' ? onLongPress() : onPress()}
        style={style}>
        <GlassMaterial borderRadius={LUCID_HALF} style={styles.lucid}>
          <View style={styles.lucidInner}>
            {/* Stacked and cross-faded rather than branched, so neither glyph shifts as the
                other arrives — both are centred in the same box. */}
            <Animated.View style={[styles.glyph, markStyle]} pointerEvents="none">
              {act ? (
                <Zap size={ICON_SIZE} color={COLORS.iconDefault} strokeWidth={ICON_STROKE_WIDTH} />
              ) : (
                <LucidMark
                  size={ICON_SIZE}
                  color={COLORS.iconDefault}
                  strokeWidth={ICON_STROKE_WIDTH}
                />
              )}
            </Animated.View>
            {/* Both layers are inert: the capsule is a single target owned by the
                GestureDetector above, and an opacity-0 layer still occupies its box. */}
            <Animated.View style={[styles.glyph, stopStyle]} pointerEvents="none">
              <Square size={STOP_GLYPH_SIZE} color={COLORS.stopRed} fill={COLORS.stopRed} />
            </Animated.View>
          </View>
        </GlassMaterial>
        <GlowOverlay
          size={GLOW_SIZE}
          id="lucidGlow"
          touchX={touchX}
          touchY={touchY}
          glowProgress={glowProgress}
        />
      </Animated.View>
    </GestureDetector>
  );
}

function useLucidButtonGestures(onPress: () => void, onLongPress: () => void) {
  const pressed = useSharedValue(0);
  const overflowX = useSharedValue(0);
  const overflowY = useSharedValue(0);
  const touchX = useSharedValue(LUCID_HALF);
  const touchY = useSharedValue(PILL_HEIGHT / 2);
  const glowProgress = useSharedValue(0);

  const gesture = useMemo(() => {
    const tap = Gesture.Tap()
      .onBegin(() => {
        touchX.set(LUCID_HALF);
        touchY.set(PILL_HEIGHT / 2);
        pressed.set(withTiming(1, { duration: 80 }));
        cancelAnimation(glowProgress);
        glowProgress.set(1);
      })
      .onFinalize(() => {
        pressed.set(withTiming(0, { duration: 150 }));
        glowProgress.set(withTiming(2, { duration: 300 }));
      })
      .onEnd((_event, success) => {
        if (success) {
          scheduleOnRN(selectionTick);
          scheduleOnRN(onPress);
        }
      });
    const longPress = Gesture.LongPress().minDuration(450)
      .onEnd((_event, success) => {
        if (success) {
          scheduleOnRN(selectionTick);
          scheduleOnRN(onLongPress);
        }
      });

    const pan = Gesture.Pan()
      .minDistance(10)
      .onUpdate((e) => {
        touchX.set(e.x);
        touchY.set(e.y);
        let ovX = 0;
        if (e.x < 0) ovX = e.x;
        else if (e.x > LUCID_BUTTON_SIZE) ovX = e.x - LUCID_BUTTON_SIZE;
        let ovY = 0;
        if (e.y < 0) ovY = e.y;
        else if (e.y > PILL_HEIGHT) ovY = e.y - PILL_HEIGHT;
        overflowX.set(ovX);
        overflowY.set(ovY);
      })
      .onEnd(() => {
        overflowX.set(withSpring(0, SPRING_BOUNCY));
        overflowY.set(withSpring(0, SPRING_BOUNCY));
      });

    return Gesture.Simultaneous(Gesture.Race(longPress, tap), pan);
  }, [pressed, overflowX, overflowY, touchX, touchY, glowProgress, onPress, onLongPress]);

  const style = useAnimatedStyle(() =>
    liquidGlassTransform(
      pressed.get(),
      overflowX.get(),
      overflowY.get(),
      LUCID_HALF,
      PILL_HEIGHT / 2
    )
  );

  return { gesture, style, touchX, touchY, glowProgress };
}

const styles = StyleSheet.create({
  lucid: {
    width: LUCID_BUTTON_SIZE,
    height: LUCID_BUTTON_SIZE,
  },
  lucidInner: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  glyph: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
