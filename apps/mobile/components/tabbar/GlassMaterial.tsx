import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import { Platform, StyleSheet, View, type StyleProp, type ViewStyle } from 'react-native';
import Animated, { type SharedValue, useAnimatedStyle } from 'react-native-reanimated';
import MaskedView from '@react-native-masked-view/masked-view';
import { COLORS } from './constants';
import { type ReactNode, useMemo } from 'react';

const FILL_GRADIENT_START = { x: 0.5, y: 0 };
const FILL_GRADIENT_END = { x: 0.5, y: 1 };

const BORDER_GRADIENT_START = { x: 0.49, y: 0 };
const BORDER_GRADIENT_END = { x: 0.51, y: 1 };
interface GlassMaterialProps {
  children: ReactNode;
  // StyleProp<ViewStyle> rather than the reference's `AnimatedStyle` union: bare AnimatedStyle
  // unions in TextStyle, whose `cursor` widens to string and no longer satisfies ViewStyle under
  // RN 0.85's types. Reanimated styles are assignable to StyleProp<ViewStyle> anyway.
  style?: StyleProp<ViewStyle>;
  borderRadius?: number | SharedValue<number>;
}

export default function GlassMaterial({ children, style, borderRadius = 32 }: GlassMaterialProps) {
  const isAnimated = typeof borderRadius === 'object' && 'get' in borderRadius;
  const staticRadius = isAnimated ? undefined : borderRadius;

  const fill = useMemo(
    () => [StyleSheet.absoluteFill, { borderRadius: staticRadius, overflow: 'hidden' as const }],
    [staticRadius]
  );

  const animatedOuter = useAnimatedStyle(() => {
    if (!isAnimated) return {};
    return {
      borderRadius: (borderRadius as SharedValue<number>).get(),
      overflow: 'hidden' as const,
    };
  });

  const animatedBorderMask = useAnimatedStyle(() => {
    if (!isAnimated) return {};
    return { borderRadius: (borderRadius as SharedValue<number>).get() };
  });

  return (
    <Animated.View
      style={[
        { borderRadius: staticRadius, overflow: 'hidden' },
        isAnimated && animatedOuter,
        style,
      ]}
      collapsable={false}>
      {/* Android gets a tonal surface where iOS gets glass, and the bar needs one or the other
          or it reads as transparent: the fill gradient below is 11% white, so with nothing
          behind it you could read the Code screen's composer straight through the tab bar.

          Not blur. expo-blur's Android path needs a `blurTarget` naming the view to sample, and
          without one it warns and silently falls back to no blur at all — so
          `experimentalBlurMethod` on its own changes nothing. Wiring a target would mean
          threading a ref from every screen's content up to a bar that floats over all of them,
          for an effect Material does not ask for anyway. A tonal surface is the local idiom and
          it is what the Android design language for this port already settled on.

          The value is iOS's own capsule colour, measured off the simulator (#212121), at the
          opacity that hides content without going flat. */}
      {Platform.OS === 'android' ? (
        <View style={[fill, { backgroundColor: 'rgba(33, 33, 33, 0.94)' }]} />
      ) : (
        <BlurView tint="dark" intensity={40} style={fill} />
      )}
      <LinearGradient
        colors={[COLORS.glassGradientTop, COLORS.glassGradientBottom]}
        start={FILL_GRADIENT_START}
        end={FILL_GRADIENT_END}
        style={fill}
      />
      {/* Gradient border: mask a linear-gradient to only show through a 1px border ring */}
      <MaskedView
        style={StyleSheet.absoluteFill}
        maskElement={
          <Animated.View
            style={[
              { flex: 1, borderWidth: 1, borderColor: 'black', borderRadius: staticRadius },
              isAnimated && animatedBorderMask,
            ]}
          />
        }
        pointerEvents="none">
        <LinearGradient
          colors={[
            COLORS.borderGradientBright,
            COLORS.borderGradientDim,
            COLORS.borderGradientMedium,
          ]}
          start={BORDER_GRADIENT_START}
          end={BORDER_GRADIENT_END}
          locations={[0, 0.5, 1]}
          style={{ flex: 1 }}
        />
      </MaskedView>
      <View style={styles.content} pointerEvents="box-none">
        {children}
      </View>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  content: { position: 'absolute', top: 0, left: 0, right: 0, bottom: 0 },
});
