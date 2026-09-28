import * as React from 'react';
import { Platform, View } from 'react-native';
import { Host, Button, Text, Row, Icon } from '@expo/ui';
import { accessibilityLabel, buttonBorderShape, buttonStyle, contentShape, foregroundStyle, frame, shapes, tint } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS, NATIVE_FONTS } from '@/lib/fonts';

const nativeFamily = Platform.OS === 'ios' ? NATIVE_FONTS : FONTS;

export interface PlanningButtonProps {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; microphone?: boolean;
  align?: 'center' | 'leading';
}

export function PlanningButton({ label, onPress, secondary = false, disabled = false, microphone = false, align = 'center' }: PlanningButtonProps) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const [width, setWidth] = React.useState(0);
  const ink = secondary || disabled ? colors.mutedForeground : colors.background;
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
