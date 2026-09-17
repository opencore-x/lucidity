import { View, type StyleProp, type ViewStyle } from 'react-native';
import { Check, Plus } from 'lucide-react-native';
import { useCardColors } from '@/components/native/deck/useCardColors';
import { StudioText } from './controls';

/** A status, not a disabled button. Membership is readable without relying on color. */
export function DeckMembership({
  added,
  label,
  style,
}: {
  added: boolean;
  label?: string;
  style?: StyleProp<ViewStyle>;
}) {
  const colors = useCardColors();
  const color = added ? colors.success : colors.muted;
  const Icon = added ? Check : Plus;
  return (
    <View
      accessible
      accessibilityLabel={label ?? (added ? 'Added to your deck' : 'Not added to your deck')}
      style={[
        {
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          paddingHorizontal: 12,
          paddingVertical: 7,
          borderRadius: 24,
          backgroundColor: added ? colors.successSurface : colors.track,
        },
        style,
      ]}>
      <Icon size={15} color={color} strokeWidth={2} />
      <StudioText size={13} bold style={{ color, flexShrink: 1 }}>
        {label ?? (added ? 'Added' : 'Not added')}
      </StudioText>
    </View>
  );
}
