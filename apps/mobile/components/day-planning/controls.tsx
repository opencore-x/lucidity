import * as React from 'react';
import { Platform, View } from 'react-native';
import { Host, Button, Text, Row, Icon } from '@expo/ui';
import { accessibilityLabel, buttonStyle, contentShape, foregroundStyle, frame, shapes, tint } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { FONTS, NATIVE_FONTS } from '@/lib/fonts';

const nativeFamily = Platform.OS === 'ios' ? NATIVE_FONTS : FONTS;

/** Each native island owns its height; the RN scroller handles the page and keyboard. */
export function PlanningText({ children, size = 16, bold = false, muted = false }: {
  children: string; size?: number; bold?: boolean; muted?: boolean;
}) {
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  return <Host matchContents={{ vertical: true }} colorScheme={colorScheme} style={{ width: '100%' }}>
    <Text textStyle={{ fontFamily: bold ? nativeFamily.bold : nativeFamily.regular, fontSize: size,
      lineHeight: size * 1.22, letterSpacing: size >= 32 ? -0.8 : 0, color: muted ? colors.muted : colors.foreground }}
      modifiers={Platform.OS === 'ios' ? [frame({ maxWidth: Infinity, alignment: 'leading' })] : []}>{children}</Text>
  </Host>;
}

export function PlanningButton({ label, onPress, secondary = false, disabled = false, microphone = false }: {
  label: string; onPress: () => void; secondary?: boolean; disabled?: boolean; microphone?: boolean;
}) {
  const colors = useCardColors();
  const { colorScheme } = useColorScheme();
  const [width, setWidth] = React.useState(0);
  const ink = secondary ? colors.foreground : colors.background;
  return <View style={{ width: '100%', minHeight: 48 }} onLayout={(event) => setWidth(event.nativeEvent.layout.width)}>
    {width > 0 && <Host matchContents={{ vertical: true }} colorScheme={colorScheme} seedColor={colors.foreground} style={{ width }}>
      <Button onPress={onPress} variant={secondary ? 'text' : 'filled'} disabled={disabled}
        style={{ width, paddingVertical: 14, borderRadius: 28 }}
        modifiers={Platform.OS === 'ios' ? [accessibilityLabel(label), buttonStyle(secondary ? 'plain' : 'glassProminent'),
          tint(colors.foreground), foregroundStyle(ink)] : []}>
        <Row spacing={10} alignment="center" modifiers={Platform.OS === 'ios'
          ? [frame({ maxWidth: Infinity, minHeight: 24 }), contentShape(shapes.rectangle())] : []}>
          {microphone && <Icon name={Icon.select({ ios: 'mic.fill', android: require('./microphone.xml') })} size={20} color={ink} />}
          <Text textStyle={{ fontFamily: nativeFamily.semibold, fontSize: 17, color: ink }}>{label}</Text>
        </Row>
      </Button>
    </Host>}
  </View>;
}

export function PlanningCard({ children }: { children: React.ReactNode }) {
  const colors = useCardColors();
  return <View style={{ backgroundColor: colors.background, borderRadius: 24, padding: 20, gap: 12 }}>{children}</View>;
}

export function PlanningActions({ children }: { children: React.ReactNode }) {
  return <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>{React.Children.map(children, (child) =>
    <View style={{ flex: 1, minWidth: 100 }}>{child}</View>)}</View>;
}
