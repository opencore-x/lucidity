import { Platform } from 'react-native';
import { Host, Button, Row, Icon, Spacer } from '@expo/ui';
import { accessibilityLabel, buttonStyle, contentShape, shapes } from '@/lib/ui/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';

const icons = {
  circle: { ios: 'circle', android: require('./circle.xml') },
  checked: { ios: 'checkmark.circle.fill', android: require('./checked.xml') },
  plus: { ios: 'plus', android: require('./plus.xml') },
  close: { ios: 'xmark', android: require('./close.xml') },
} as const;

export interface PlanningIconButtonProps {
  icon: keyof typeof icons; label: string; onPress: () => void; disabled?: boolean; selected?: boolean;
}

export function PlanningIconButton({ icon, label, onPress, disabled = false, selected = false }: PlanningIconButtonProps) {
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
