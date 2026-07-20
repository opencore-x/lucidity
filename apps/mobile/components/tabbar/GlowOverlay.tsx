import Animated, { interpolate, useAnimatedStyle, type SharedValue } from 'react-native-reanimated';
import Svg, { Defs, RadialGradient, Stop, Rect } from 'react-native-svg';

/**
 * The radial ripple that expands from the touch point when a tab commits (GH #96).
 *
 * Lifted out of the reference's SearchBar.tsx, which is otherwise not ported — its morphing text
 * input needs `react-native-keyboard-controller`, and our Search is a destination rather than an
 * input, so that whole surface doesn't map. The glow does, and the pill uses it.
 *
 * `glowProgress` runs 0 → 1 while pressed (holding at full opacity) then 1 → 2 on release, which
 * is when it expands and fades. Two phases in one value, hence the branch rather than a single
 * interpolation.
 */
interface GlowOverlayProps {
  size: number;
  id: string;
  touchX: SharedValue<number>;
  touchY: SharedValue<number>;
  glowProgress: SharedValue<number>;
}

export function GlowOverlay({ size, id, touchX, touchY, glowProgress }: GlowOverlayProps) {
  const half = size / 2;

  const glowStyle = useAnimatedStyle(() => {
    const progress = glowProgress.get();
    const opacity =
      progress <= 1 ? progress * 0.2 : interpolate(progress, [1, 2], [0.2, 0], 'clamp');
    const scale = progress <= 1 ? 1 : interpolate(progress, [1, 2], [1, 4], 'clamp');

    return {
      opacity,
      transform: [
        { translateX: touchX.get() - half },
        { translateY: touchY.get() - half },
        { scale },
      ],
    };
  });

  return (
    <Animated.View
      style={[{ position: 'absolute', top: 0, left: 0, width: size, height: size }, glowStyle]}
      pointerEvents="none">
      <Svg width={size} height={size}>
        <Defs>
          <RadialGradient id={id} cx="50%" cy="50%" r="50%">
            <Stop offset="0%" stopColor="#fff" stopOpacity={1} />
            <Stop offset="100%" stopColor="#fff" stopOpacity={0} />
          </RadialGradient>
        </Defs>
        <Rect width={size} height={size} fill={`url(#${id})`} />
      </Svg>
    </Animated.View>
  );
}
