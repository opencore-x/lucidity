import { Host, Icon } from '@expo/ui';
import { IconButton } from '@expo/ui/jetpack-compose';
import { fillMaxSize } from '@expo/ui/jetpack-compose/modifiers';
import { useColorScheme } from '@/hooks/useColorScheme';
import { COLORS } from '@/lib/theme';
import type { PlanningIconButtonProps } from './icon-button';

export type { PlanningIconButtonProps } from './icon-button';

const icons = { circle: require('./circle.xml'), checked: require('./checked.xml'), plus: require('./plus.xml'), close: require('./close.xml') };

export function PlanningIconButton({ icon, label, onPress, disabled = false, selected = false }: PlanningIconButtonProps) {
  const { colorScheme } = useColorScheme();
  const colors = COLORS[colorScheme];
  return <Host ignoreSafeArea="all" colorScheme={colorScheme} style={{ width: 48, height: 48 }}>
    <IconButton onClick={onPress} enabled={!disabled} modifiers={[fillMaxSize()]}>
      <Icon name={icons[icon]} accessibilityLabel={label} size={icon === 'circle' || icon === 'checked' ? 25 : 18}
        color={selected && !disabled ? colors.foreground : colors.mutedForeground} />
    </IconButton>
  </Host>;
}
