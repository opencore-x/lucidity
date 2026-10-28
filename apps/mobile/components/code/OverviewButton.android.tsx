import { Pressable } from 'react-native';
import { SfIcon } from '@/lib/icons/sfToLucide';
import { useThemeColors } from '@/hooks/useColorScheme';

export function OverviewButton({ onPress }: { onPress: () => void }) {
  const colors = useThemeColors();
  return <Pressable accessibilityRole="button" accessibilityLabel="Conversation overview" onPress={onPress}
    android_ripple={{ color: colors.border, borderless: true }}
    style={{ width: 48, height: 48, alignItems: 'center', justifyContent: 'center' }}>
    <SfIcon name="text.alignleft" size={21} color={colors.foreground} />
  </Pressable>;
}
