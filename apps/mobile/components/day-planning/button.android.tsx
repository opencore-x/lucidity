import { Host, Icon, Row, Text } from '@expo/ui';
import { Button, Shape, TextButton } from '@expo/ui/jetpack-compose';
import { defaultMinSize, fillMaxWidth } from '@expo/ui/jetpack-compose/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import { FONTS } from '@/lib/fonts';
import type { PlanningButtonProps } from './button';

export type { PlanningButtonProps } from './button';

export function PlanningButton({ label, onPress, secondary = false, disabled = false, microphone = false, align = 'center' }: PlanningButtonProps) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  const ink = secondary ? colors.mutedForeground : colors.background;
  const NativeButton = secondary ? TextButton : Button;
  // Material seed colours generate a tonal palette, even for black and white.
  // Set the button's actual colours to preserve the planning palette.
  return <Host matchContents={{ vertical: true }} ignoreSafeArea="all" colorScheme={colorScheme} style={{ width: '100%' }}>
    <NativeButton onClick={onPress} enabled={!disabled}
      contentPadding={secondary ? { start: 4, end: 4, top: 0, bottom: 0 } : undefined}
      colors={{ containerColor: secondary ? 'transparent' : colors.foreground, contentColor: ink,
        disabledContainerColor: secondary ? 'transparent' : colors.card, disabledContentColor: colors.mutedForeground }}
      shape={Shape.RoundedCorner({ cornerRadii: { topStart: 18, topEnd: 18, bottomStart: 18, bottomEnd: 18 } })}
      modifiers={[fillMaxWidth(), defaultMinSize({ minHeight: secondary ? 44 : 54 })]}>
      <Row spacing={10} alignment="center" modifiers={align === 'leading' ? [fillMaxWidth()] : []}>
        {microphone && <Icon name={require('./microphone.xml')} size={18} color={ink} />}
        <Text textStyle={{ fontFamily: secondary ? FONTS.medium : FONTS.semibold, fontSize: secondary ? 14 : 16,
          color: disabled ? colors.mutedForeground : ink }}>{label}</Text>
      </Row>
    </NativeButton>
  </Host>;
}
