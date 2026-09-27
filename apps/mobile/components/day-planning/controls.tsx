import * as React from 'react';
import { Platform, Text as RNText, View, type StyleProp, type TextStyle } from 'react-native';
import { Host, Button, Text, Row, Icon, Spacer } from '@expo/ui';
import { MenuView, type MenuAction } from '@expo/ui/community/menu';
import { Ellipsis } from 'lucide-react-native';
import { accessibilityLabel, buttonBorderShape, buttonStyle, contentShape, foregroundStyle, frame, shapes, tint } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { COLORS } from '@/lib/theme';
import { FONTS, NATIVE_FONTS } from '@/lib/fonts';

const nativeFamily = Platform.OS === 'ios' ? NATIVE_FONTS : FONTS;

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

export function PlanningButton({ label, onPress, secondary = false, disabled = false, microphone = false, align = 'center' }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; microphone?: boolean;
  align?: 'center' | 'leading';
}) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const [width, setWidth] = React.useState(0);
  const ink = secondary ? colors.mutedForeground : colors.background;
  return <View style={{ width: '100%', minHeight: secondary ? 44 : 54 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {width > 0 && <Host matchContents={{ vertical: true }} ignoreSafeArea="all" colorScheme={colorScheme} seedColor={colors.foreground} style={{ width }}>
      <Button onPress={onPress} variant={secondary ? 'text' : 'filled'} disabled={disabled}
        style={{ width, borderRadius: 18 }}
        modifiers={Platform.OS === 'ios' ? [accessibilityLabel(label), buttonStyle(secondary ? 'plain' : 'glassProminent'),
          buttonBorderShape('roundedRectangle', 18), tint(colors.foreground), foregroundStyle(ink)] : []}>
        <Row spacing={10} alignment="center" modifiers={Platform.OS === 'ios'
          ? [frame({ maxWidth: Infinity, minHeight: secondary ? 44 : 38, alignment: align }), contentShape(shapes.rectangle())] : []}>
          {microphone && <Icon name={Icon.select({ ios: 'mic.fill', android: require('./microphone.xml') })} size={18} color={ink} />}
          <Text textStyle={{ fontFamily: secondary ? nativeFamily.medium : nativeFamily.semibold, fontSize: secondary ? 14 : 16, color: ink }}>{label}</Text>
        </Row>
      </Button>
    </Host>}
  </View>;
}

const icons = {
  circle: { ios: 'circle', android: require('./circle.xml') },
  checked: { ios: 'checkmark.circle.fill', android: require('./checked.xml') },
  plus: { ios: 'plus', android: require('./plus.xml') },
  close: { ios: 'xmark', android: require('./close.xml') },
} as const;

export function PlanningIconButton({ icon, label, onPress, disabled = false, selected = false }: {
  icon: keyof typeof icons; label: string; onPress: () => void; disabled?: boolean; selected?: boolean;
}) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  return <Host ignoreSafeArea="all" colorScheme={colorScheme} style={{ width: 44, height: 44 }}>
    <Button onPress={onPress} variant="text" disabled={disabled}
      modifiers={Platform.OS === 'ios' ? [buttonStyle('plain'), accessibilityLabel(label)] : []}>
      <Row alignment="center" style={{ width: 44, height: 44 }}
        modifiers={Platform.OS === 'ios' ? [contentShape(shapes.rectangle())] : []}>
        <Spacer />
        <Icon name={Platform.OS === 'ios' ? icons[icon].ios : icons[icon].android} accessibilityLabel={label}
          size={icon === 'circle' || icon === 'checked' ? 25 : 18} color={selected ? colors.foreground : colors.mutedForeground} />
        <Spacer />
      </Row>
    </Button>
  </Host>;
}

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
