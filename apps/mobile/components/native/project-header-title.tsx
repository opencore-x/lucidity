import { Platform, Text, useWindowDimensions } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { Button, Host, RNHostView } from '@expo/ui/swift-ui';
import { accessibilityLabel, buttonStyle } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

export function ProjectHeaderTitle({ title, subtitle, progress, onPress }: {
  title: string;
  subtitle?: string;
  progress: { value: number };
  onPress?: () => void;
}) {
  const { colorScheme } = useColorScheme();
  const { width, fontScale } = useWindowDimensions();
  const style = useAnimatedStyle(() => ({ opacity: Platform.OS === 'ios' ? progress.value : 1 }));
  const label = (
    <RNHostView matchContents>
      <Animated.View style={[{ minHeight: 44, maxWidth: Math.max(120, width - 160), paddingHorizontal: 8, alignItems: 'center', justifyContent: 'center' }, style]}>
        <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontFamily: FONTS.semibold, fontSize: 17, color: COLORS[colorScheme].foreground }}>{title}</Text>
        {subtitle ? <Text numberOfLines={1} maxFontSizeMultiplier={1.2} style={{ fontFamily: FONTS.regular, fontSize: 12, color: COLORS[colorScheme].mutedForeground }}>{subtitle}</Text> : null}
      </Animated.View>
    </RNHostView>
  );
  return (
    <Host key={fontScale} matchContents={{ horizontal: true }} style={{ height: 44 }} colorScheme={colorScheme} ignoreSafeArea="all">
      {onPress ? (
        <Button onPress={onPress} modifiers={[buttonStyle('plain'), accessibilityLabel(`${title}, project settings`)]}>
          {label}
        </Button>
      ) : label}
    </Host>
  );
}
