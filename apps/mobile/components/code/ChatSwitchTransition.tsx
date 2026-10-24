import * as React from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  StyleSheet,
  View,
} from 'react-native';
import { BlurView } from 'expo-blur';
import { useChatSwitchTransition } from '@/hooks/useChatSwitchTransition';

/** Key this boundary by conversation so interrupted switches cancel their pending mount. */
export function ChatSwitchTransition({
  children,
  scheme,
}: {
  children: (onReady: () => void) => React.ReactNode;
  scheme: 'light' | 'dark';
}) {
  const { mountTranscript, ready, onReady } = useChatSwitchTransition();
  const [finished, setFinished] = React.useState(false);
  const [reduceMotion, setReduceMotion] = React.useState(true);
  const [reduceTransparency, setReduceTransparency] = React.useState(true);
  const [opacity] = React.useState(() => new Animated.Value(1));
  const [pulse] = React.useState(() => new Animated.Value(0.45));

  React.useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (active) setReduceMotion(value);
      })
      .catch(() => {});
    if (Platform.OS === 'ios') {
      void AccessibilityInfo.isReduceTransparencyEnabled()
        .then((value) => {
          if (active) setReduceTransparency(value);
        })
        .catch(() => {});
    }
    const motion = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      setReduceMotion,
    );
    const transparency = AccessibilityInfo.addEventListener(
      'reduceTransparencyChanged',
      setReduceTransparency,
    );
    return () => {
      active = false;
      motion.remove();
      transparency.remove();
    };
  }, []);

  React.useEffect(() => {
    if (reduceMotion || ready) return;
    const animation = Animated.loop(
      Animated.sequence([
        Animated.timing(pulse, {
          toValue: 0.8,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
          isInteraction: false,
        }),
        Animated.timing(pulse, {
          toValue: 0.45,
          duration: 900,
          easing: Easing.inOut(Easing.sin),
          useNativeDriver: true,
          isInteraction: false,
        }),
      ]),
    );
    animation.start();
    return () => animation.stop();
  }, [pulse, ready, reduceMotion]);

  React.useEffect(() => {
    if (!ready) return;
    const animation = Animated.timing(opacity, {
      toValue: 0,
      duration: reduceMotion ? 0 : 220,
      easing: Easing.out(Easing.quad),
      useNativeDriver: true,
      isInteraction: false,
    });
    animation.start(({ finished: completed }) => {
      if (completed) setFinished(true);
    });
    return () => animation.stop();
  }, [opacity, ready, reduceMotion]);

  const dark = scheme === 'dark';
  return (
    <View style={styles.container}>
      <View
        style={styles.container}
        pointerEvents={finished ? 'auto' : 'none'}
        accessibilityElementsHidden={!finished}
        importantForAccessibility={finished ? 'auto' : 'no-hide-descendants'}
      >
        {mountTranscript ? children(onReady) : null}
      </View>
      {!finished ? (
        <Animated.View
          style={[StyleSheet.absoluteFill, { opacity }]}
          accessible
          accessibilityLabel="Loading conversation"
          accessibilityRole="progressbar"
          accessibilityState={{ busy: true }}
        >
          <View
            style={[
              StyleSheet.absoluteFill,
              {
                backgroundColor: dark ? '#111111' : '#FFFFFF',
                opacity: reduceTransparency ? 1 : 0.82,
              },
            ]}
          />
          <Animated.View
            accessibilityElementsHidden
            importantForAccessibility="no-hide-descendants"
            style={[styles.placeholders, { opacity: pulse }]}
          >
            <View
              style={[
                styles.bubble,
                styles.prompt,
                { backgroundColor: dark ? '#414146' : '#D4D4DA' },
              ]}
            />
            <View
              style={[
                styles.bubble,
                styles.reply,
                { backgroundColor: dark ? '#303035' : '#E2E2E7' },
              ]}
            />
            <View
              style={[
                styles.bubble,
                styles.shortReply,
                { backgroundColor: dark ? '#303035' : '#E2E2E7' },
              ]}
            />
          </Animated.View>
          {Platform.OS === 'ios' && !reduceTransparency ? (
            <BlurView
              pointerEvents="none"
              tint={dark ? 'systemThinMaterialDark' : 'systemThinMaterialLight'}
              intensity={35}
              style={StyleSheet.absoluteFill}
            />
          ) : null}
        </Animated.View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  placeholders: {
    flex: 1,
    justifyContent: 'center',
    alignSelf: 'center',
    width: '100%',
    maxWidth: 600,
    paddingHorizontal: 32,
    gap: 18,
  },
  bubble: { borderRadius: 22 },
  prompt: { height: 52, width: '52%', alignSelf: 'flex-end', marginBottom: 16 },
  reply: { height: 16, width: '78%' },
  shortReply: { height: 16, width: '58%' },
});
