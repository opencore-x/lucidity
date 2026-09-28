import * as React from 'react';
import { Text as RNText, View, type StyleProp, type TextStyle } from 'react-native';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { Ellipsis } from 'lucide-react-native';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';

export function PlanningText({ children, size = 15, bold = false, muted = false, style, label = false, maxFontSizeMultiplier }: {
  children: React.ReactNode; size?: number; bold?: boolean; muted?: boolean;
  style?: StyleProp<TextStyle>; label?: boolean; maxFontSizeMultiplier?: number;
}) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  return <RNText maxFontSizeMultiplier={maxFontSizeMultiplier ?? (size >= 28 ? 1.3 : undefined)} accessibilityRole={bold && size >= 28 ? 'header' : undefined}
    style={[{ fontFamily: bold ? FONTS.bold : label ? FONTS.semibold : FONTS.regular,
      fontSize: size, lineHeight: size * (size >= 32 ? 1.05 : 1.45),
      letterSpacing: label ? 1.2 : size >= 32 ? -1.6 : -0.15,
      color: muted ? colors.mutedForeground : colors.foreground }, style]}>{children}</RNText>;
}

export { PlanningButton } from './button';

export { PlanningIconButton } from './icon-button';

export function PlanningMenu({ label = 'Plan options', actions, onSelect }: {
  label?: string; actions: MenuAction[]; onSelect: (id: string) => void;
}) {
  const { colorScheme } = useColorScheme();
  return <MenuView actions={actions} onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event)}>
    <View accessible accessibilityRole="button" accessibilityLabel={label}
      style={{ width: 44, height: 44, alignItems: 'center', justifyContent: 'center' }}>
      <Ellipsis size={22} color={COLORS[colorScheme].mutedForeground} />
    </View>
  </MenuView>;
}

export function PlanningCard({ children }: { children: React.ReactNode }) {
  const colors = useCardColors();
  return <View style={{ backgroundColor: colors.background, borderRadius: 18, borderCurve: 'continuous', padding: 16, gap: 10 }}>{children}</View>;
}

export function PlanningActions({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{React.Children.map(children, (child) =>
    <View style={{ flex: 1, minWidth: 100 }}>{child}</View>)}</View>;
}
